#!/usr/bin/env python3
"""Painel de Controle — servidor local.

Ferramenta INTERNA de gerenciamento de projeto, usada pelo dono do projeto e
pelo agente que trabalha nele. Não é a UI de um produto e não vai para usuário
final: aqui aparecem caminho de arquivo, log e estado interno de propósito.

O servidor NUNCA escreve nos .md — quem escreve neles é o agente, pela linha de
comando. O Painel só guarda a camada de revisão do dono, em dados/.

NÃO TEM AUTENTICAÇÃO. Veja o aviso de segurança no README antes de mudar o
endereço de escuta.

Uso:  python3 servidor.py [porta]
      abre em http://127.0.0.1:8765
"""
import os, re, sys, json, time, mimetypes, threading, hashlib, urllib.parse, fcntl, tempfile
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

# As bibliotecas do Painel moram ao lado dele, não numa pasta do projeto que ele
# está gerenciando: assim uma cópia recém-clonada roda sem configurar nada.
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
# Toda configuração que depende da máquina está em lib/config.py, que lê o
# ambiente. PAINEL_DIR aponta para uma CÓPIA dos dados: é assim que se testa
# escrita sem sujar o arquivo real, já que tudo que o Painel grava sai assinado
# pelo dono e não há como distinguir um teste de uma revisão de verdade.
from config import PAINEL, WEB, DADOS, MD, OUT, ENDERECO, DONO, DONO_NOME, AGENTE
import docmeta as D
import revisao as R
import markdown

PORTA = int(sys.argv[1]) if len(sys.argv) > 1 else 8765

class _TravaDados:
    """A trava dos dados do Painel: a de thread MAIS uma de arquivo.

    A de thread sozinha não bastava. O inbox.py é outro PROCESSO e lê-altera-grava
    o mesmo anotacoes.json; um lock de thread não o enxerga. O resultado visível
    foi um `FileNotFoundError: anotacoes.json.tmp` no inbox, quando o servidor
    renomeou o .tmp primeiro. O invisível é pior: uma gravação no meio da outra
    some inteira, sem erro. `flock` é o que os dois processos compartilham.

    Não é reentrante: nenhum `with _trava:` daqui aninha outro, e aninhar
    travaria o processo contra si mesmo."""
    def __init__(self):
        self._t = threading.Lock()
        self._fh = None
    def __enter__(self):
        self._t.acquire()
        try:
            os.makedirs(DADOS, exist_ok=True)
            self._fh = open(f"{DADOS}/.anotacoes.trava", "w")
            fcntl.flock(self._fh, fcntl.LOCK_EX)
        except Exception:
            self._t.release(); raise
        return self
    def __exit__(self, *a):
        try:
            if self._fh:
                fcntl.flock(self._fh, fcntl.LOCK_UN); self._fh.close(); self._fh = None
        finally:
            self._t.release()

_trava = _TravaDados()
BACKUPS = f"{DADOS}/backups"

def gravar_anotacoes(d):
    """escrita atômica + backup rotativo: a camada de revisão do dono é
    o único dado do Painel que não dá para regerar a partir de outra coisa."""
    os.makedirs(BACKUPS, exist_ok=True)
    alvo = f"{DADOS}/anotacoes.json"
    antigos = sorted(os.listdir(BACKUPS))
    # No máximo um backup por minuto. O rascunho grava sozinho a cada pausa na
    # digitação, e sem este freio os 40 backups passariam a cobrir uns poucos
    # minutos — justo quando servem para voltar horas atrás.
    recente = antigos and time.time() - os.path.getmtime(f"{BACKUPS}/{antigos[-1]}") < 60
    if os.path.exists(alvo) and not recente:
        carimbo = time.strftime("%Y%m%d-%H%M%S")
        import shutil; shutil.copy2(alvo, f"{BACKUPS}/anotacoes-{carimbo}.json")
        antigos = sorted(os.listdir(BACKUPS))
        for velho in antigos[:-40]: os.remove(f"{BACKUPS}/{velho}")
    d.pop("grupos", None)   # herança: grupo agora é derivado dos eventos
    d["atualizado"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    # .tmp de nome ÚNICO: os dois processos usavam "anotacoes.json.tmp", e um
    # renomeava o arquivo que o outro ainda estava escrevendo
    fd, tmp = tempfile.mkstemp(dir=DADOS, prefix=".anotacoes-", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(d, fh, ensure_ascii=False, indent=1)
        fh.flush(); os.fsync(fh.fileno())
    os.replace(tmp, alvo)

def secao_oficial(doc, section_id):
    """markdown atual de uma seção + hash — o servidor calcula, não confia no cliente"""
    caminho = f"{MD}/{doc}"
    if not doc or not os.path.exists(caminho): return None, None
    _, corpo = D.ler(caminho)
    for s in D.secoes(corpo):
        if s["id"] == section_id:
            t = re.sub(r"<!--\s*id:.*?-->\n?", "", s["texto"])
            return t, hash_conteudo(t)
    return None, None

def novo_id():
    return "ev-" + time.strftime("%Y%m%d-%H%M%S") + "-" + hashlib.sha1(
        str(time.time_ns()).encode()).hexdigest()[:4]

# Até certa altura o campo se chamava `prioridade_<chave do dono>`. O nome saiu
# do código — um campo de dado não deve carregar o nome de ninguém —, mas os
# eventos já gravados continuam com ele, e migrar 700 KB de revisão para trocar
# uma chave não paga o risco. Então o nome velho é RECONSTRUÍDO a partir da
# configuração e lido; só a escrita usa o nome novo.
PRI_LEGADO = f"prioridade_{DONO}"

def pri_de(ev):
    """a prioridade que o dono deu ao evento, do nome novo ou do antigo"""
    for k in ("prioridade", PRI_LEGADO):
        if ev.get(k): return ev[k]
    return "media"

def gravar_prioridade(ev, valor):
    """grava só o nome novo, e apaga o antigo do evento que tocar: dois nomes
    para o mesmo dado é a receita de um divergir do outro"""
    ev["prioridade"] = valor
    ev.pop(PRI_LEGADO, None)

def pri_pedida(c):
    """a prioridade que o cliente mandou (aceita o nome antigo: há curl por aí)"""
    v = c.get("prioridade")
    return c.get(PRI_LEGADO) if v is None else v

TIPOS = {"nota", "resposta", "sugestao", "marcar", "decisao", "duvida", "nota_galeria"}
VEREDITOS = {None, "", "manter", "remover", "revisar_depois", "destaque"}
PRIORIDADES = {"baixa", "media", "alta"}

# ---------------------------------------------------------------- revisão avulsa
# Uma "avulsa" é uma thread estilo e-mail: não nasce presa a documento, seção
# nem item da galeria. Reaproveita o evento — mesma fila, mesmo histórico, mesma
# prioridade e grupo — só troca o corpo único por uma lista de mensagens.
# De quem é a vez NÃO fica gravado: sai do estado + da última mensagem enviada,
# porque campo derivado que se grava é campo que um dia diverge.

aguardando       = R.aguardando
rascunho_pendente = R.rascunho_pendente

def enriquecer(ev):
    """campos derivados que a tela usa; nunca gravados"""
    # a tela lê só `prioridade`; quem ainda tem o nome velho do campo é
    # normalizado aqui, senão uma revisão antiga apareceria como "média"
    ev["prioridade"]  = pri_de(ev)
    ev["aguardando"] = R.aguardando(ev)
    ev["conversa"]   = R.conversa(ev)
    # o texto é guardado puro; o HTML é só para ler. Sem isso, uma resposta com
    # tabela ou lista vira parede de texto — e a thread virou o canal principal.
    for m in ev["conversa"]:
        m["texto_html"] = render(m.get("texto") or "")
    ev["rotulo_conversa"] = R.rotulo(ev)
    ev["alvo_texto"] = R.alvo(ev)
    if ev.get("contexto"):
        ev["contexto_msgs"] = R.contexto_de(ev, anotacoes()["eventos"])
    return ev

def proximo_thread_id(d):
    n = 0
    for e in d["eventos"]:
        t = e.get("thread_id") or ""
        if t.startswith("avulsa-"):
            try: n = max(n, int(t.split("-")[1]))
            except ValueError: pass
    return f"avulsa-{n + 1:05d}"

def nova_mensagem(ev, autor, texto, estado_envio, responde_a=None):
    agora = time.strftime("%Y-%m-%dT%H:%M:%S")
    m = {"n": len(ev.get("mensagens") or []) + 1, "autor": autor, "texto": texto,
         "criado_em": agora, "enviado_em": agora if estado_envio == "enviado" else None,
         "estado_envio": estado_envio, "responde_a": responde_a}
    if not ev.get("mensagens"): ev["mensagens"] = []
    ev["mensagens"].append(m)
    return m

def grupos_em_uso(d):
    """os grupos são derivados dos eventos, não guardados à parte. Grupo sem
    nenhuma revisão simplesmente deixa de existir — sem lista para limpar."""
    c = {}
    for e in d["eventos"]:
        if e.get("estado") == "cancelado": continue
        g = e.get("grupo")
        if g: c[g] = c.get(g, 0) + 1
    return c

def desarquivar(ev):
    """Reabrir desarquiva. Uma conversa viva escondida da lista é uma conversa
    esquecida, e o único jeito de reencontrá-la seria o filtro de arquivadas —
    onde ninguém procura o que está em andamento."""
    if ev.get("arquivado_em"):
        ev["arquivado_em"] = None
        anotar_historico(ev, "desarquivada", "reaberta")

def anotar_historico(ev, acao, detalhe=None):
    ev.setdefault("historico", []).append(
        {"quando": time.strftime("%Y-%m-%dT%H:%M:%S"), "acao": acao, "detalhe": detalhe})

def versao_docs():
    """hash dos mtimes: a página usa para saber que o agente mexeu em algo"""
    partes = []
    for f in sorted(os.listdir(MD)):
        if f.endswith(".md"): partes.append(f"{f}:{os.path.getmtime(f'{MD}/{f}')}")
    for extra in (f"{DADOS}/anotacoes.json", f"{DADOS}/galeria.json"):
        if os.path.exists(extra): partes.append(f"{extra}:{os.path.getmtime(extra)}")
    return hashlib.sha1("|".join(partes).encode()).hexdigest()[:16]

def versao_app():
    """hash dos arquivos da própria interface. A página se atualiza sozinha com
    dado novo, mas continua rodando o JS que foi carregado — e o agente muda
    esse JS o tempo todo. Sem este aviso, o dono testa um conserto com o código
    antigo e conclui que não foi consertado."""
    partes = []
    for f in ("index.html", "app.js", "estilo.css"):
        c = f"{WEB}/{f}"
        if os.path.exists(c): partes.append(f"{f}:{os.path.getmtime(c)}")
    return hashlib.sha1("|".join(partes).encode()).hexdigest()[:12]

def hash_conteudo(t):
    return hashlib.sha1(re.sub(r"\s+", " ", t).strip().encode()).hexdigest()[:12]

def render(md_texto):
    return markdown.markdown(md_texto, extensions=["tables", "sane_lists", "fenced_code"])

def anotacoes():
    p = f"{DADOS}/anotacoes.json"
    if not os.path.exists(p): return {"versao": 1, "eventos": []}
    return json.load(open(p))

def eventos_por_secao():
    mapa = {}
    for e in anotacoes()["eventos"]:
        if e.get("estado") == "cancelado": continue
        mapa.setdefault((e.get("documento"), e.get("section_id")), []).append(enriquecer(e))
    return mapa

def documento(nome):
    caminho = f"{MD}/{nome}"
    meta, corpo = D.ler(caminho)
    mapa = eventos_por_secao()
    secs = []
    for s in D.secoes(corpo):
        texto = re.sub(r"<!--\s*id:.*?-->\n?", "", s["texto"])
        # o título já aparece na barra da seção; não repetir dentro do corpo
        corpo_sec = re.sub(r"^#{2,3}\s+.*$", "", texto, count=1, flags=re.M)
        efetivo = D.herdar(meta, s["meta"])
        h = hash_conteudo(texto)
        ev = mapa.get((nome, s["id"]), [])
        for x in ev:
            x["conflito"] = bool(x.get("hash_base") and x["hash_base"] != h)
        secs.append({"id": s["id"], "titulo": s["titulo"], "nivel": s["nivel"],
                     "meta": efetivo, "html": render(corpo_sec), "markdown": texto,
                     "hash": h, "lista_eventos": ev,
                     "eventos": len(ev), "eventos_novos": sum(1 for x in ev if x["estado"] == "novo"),
                     "conferir": sum(1 for x in ev if x.get("precisa_conferencia") and x["estado"] == "novo"),
                     "conflitos": sum(1 for x in ev if x.get("conflito"))})
    abertura = corpo[:D.secoes(corpo)[0]["inicio"]] if D.secoes(corpo) else corpo
    abertura = re.sub(r"^#\s+.*$", "", abertura, count=1, flags=re.M)
    return {"nome": nome, "meta": meta, "abertura_html": render(abertura),
            "secoes": secs, "mtime": int(os.path.getmtime(caminho)),
            "caminho_real": caminho}

def indice():
    docs = []
    mapa = eventos_por_secao()
    for f in sorted(os.listdir(MD)):
        if not f.endswith(".md"): continue
        meta, corpo = D.ler(f"{MD}/{f}")
        secs = D.secoes(corpo)
        ev = sum(len(v) for (d, _), v in mapa.items() if d == f)
        evn = sum(sum(1 for x in v if x["estado"] == "novo")
                  for (d, _), v in mapa.items() if d == f)
        secs_com_ev = {sid for (d, sid), v in mapa.items() if d == f and v}
        docs.append({"nome": f, "meta": meta, "n_secoes": len(secs),
                     "secoes_revisadas": sorted(x for x in secs_com_ev if x),
                     "mtime": int(os.path.getmtime(f"{MD}/{f}")),
                     "eventos": ev, "eventos_novos": evn,
                     "secoes": [{"id": s["id"], "titulo": s["titulo"], "nivel": s["nivel"],
                                 "meta": D.herdar(meta, s["meta"]),
                                 "eventos": len(mapa.get((f, s["id"]), []))} for s in secs]})
    return {"versao": versao_docs(), "gerado_em": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "documentos": docs}

def busca(termo):
    termo = termo.lower().strip()
    if len(termo) < 2: return []
    achados = []
    for f in sorted(os.listdir(MD)):
        if not f.endswith(".md"): continue
        meta, corpo = D.ler(f"{MD}/{f}")
        for s in D.secoes(corpo):
            t = s["texto"]
            if termo in t.lower():
                i = t.lower().index(termo)
                achados.append({"doc": f, "secao_id": s["id"], "titulo": s["titulo"],
                                "meta": D.herdar(meta, s["meta"]),
                                "trecho": re.sub(r"\s+", " ", t[max(0, i-90):i+160])})
    return achados

SEGURO = re.compile(r"^[A-Za-z0-9 _.,()\-/áéíóúâêôãõçÁÉÍÓÚÂÊÔÃÕÇ]+$")

class Painel(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass

    def responder(self, corpo, tipo="application/json; charset=utf-8", codigo=200, cache=False):
        if isinstance(corpo, (dict, list)):
            corpo = json.dumps(corpo, ensure_ascii=False).encode()
        elif isinstance(corpo, str):
            corpo = corpo.encode()
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "max-age=86400" if cache else "no-store")
        self.end_headers()
        self.wfile.write(corpo)

    def arquivo(self, caminho, raiz, cache=False):
        # FALHA JÁ CORRIGIDA, e vale explicar porque o código antigo
        # PARECIA certo: ele fazia realpath nos dois lados — o que já barra
        # link simbólico e `..` que sai da árvore — e então comparava com
        # `startswith`. O problema é que prefixo de STRING não é fronteira de
        # CAMINHO: ".../output_qualquer/x" começa com a string
        # ".../output" e passava. Confirmado por teste:
        #   GET /midia/../output_teste_b0/alvo.txt  ->  200, conteúdo entregue
        # Era preciso `--path-as-is` no curl para reproduzir: o cliente normaliza
        # o `..` antes de enviar, e por isso o primeiro teste deu 404 e me enganou.
        # `commonpath` compara componente por componente, que é a pergunta certa.
        real = os.path.realpath(caminho)
        base = os.path.realpath(raiz)
        try:
            dentro = os.path.commonpath([real, base]) == base
        except ValueError:          # caminhos sem raiz comum
            dentro = False
        if not dentro or not os.path.isfile(real):
            return self.responder({"erro": "não encontrado"}, codigo=404)
        tipo = mimetypes.guess_type(real)[0] or "application/octet-stream"
        tam = os.path.getsize(real)
        # Range, para o vídeo poder buscar
        faixa = self.headers.get("Range")
        if faixa and tipo.startswith("video"):
            m = re.match(r"bytes=(\d+)-(\d*)", faixa)
            ini = int(m.group(1)); fim = int(m.group(2)) if m.group(2) else tam - 1
            with open(real, "rb") as fh:
                fh.seek(ini); dados = fh.read(fim - ini + 1)
            self.send_response(206)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Range", f"bytes {ini}-{fim}/{tam}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(dados)))
            self.end_headers(); self.wfile.write(dados); return
        self.responder(open(real, "rb").read(), tipo, cache=cache)

    def origem_estranha(self):
        """Recusa escrita vinda de outra origem.

        Sem isto, uma página qualquer aberta no navegador do dono conseguiria
        POSTar aqui: o preflight do CORS barra o que manda JSON, mas um POST de
        formulário simples não tem preflight, e `/api/thread/<id>/enviar` nem
        corpo precisa. O `Origin` vem em toda requisição desse tipo; a nossa
        própria página manda o mesmo host da requisição. curl e o inbox.py não
        mandam Origin nenhum e seguem funcionando."""
        origem = self.headers.get("Origin")
        if not origem: return False
        try: host = urllib.parse.urlparse(origem).netloc
        except Exception: return True
        return host != self.headers.get("Host")

    def drenar(self):
        """lê o corpo UMA vez e guarda. Chamado no início de todo POST/PATCH:
        rota que não lê o corpo deixa os bytes no socket, e com keep-alive eles
        viram o início da requisição seguinte, que falha sem explicação."""
        LIMITE = 2_000_000
        n = int(self.headers.get("Content-Length") or 0)
        if 0 < n <= LIMITE:
            bruto = self.rfile.read(n)
        else:
            # JÁ CORRIGIDO: antes era `else b""`, o que NAO lia os bytes —
            # e aí eles ficavam no socket, que é o exato problema que o docstring
            # desta função avisa. Com keep-alive, viram o início da requisição
            # seguinte. Corpo grande demais agora é DESCARTADO em pedaços, com
            # memória limitada: nunca mais de 64 KB de cada vez.
            resto, bruto = n, b""
            while resto > 0:
                pedaco = self.rfile.read(min(65536, resto))
                if not pedaco:
                    break
                resto -= len(pedaco)
        try: self._corpo = json.loads(bruto.decode("utf-8")) if bruto else None
        except Exception: self._corpo = None

    def ler_json(self):
        return getattr(self, "_corpo", None)

    def _protegido(self, fn):
        """Responde 500 em vez de derrubar a conexão.

        Sem isto, uma exceção numa rota de escrita fecha o socket sem resposta:
        o fetch do navegador falha sem corpo, nada aparece no console da página,
        e o botão parece apenas não fazer nada. Foi assim que uma chamada a um
        método que não existe (`self.corpo()`) ficou escondida no POST de
        /api/sensiveis — o do_GET já se protegia, o do_POST não."""
        try:
            fn()
        except BrokenPipeError:
            pass
        except Exception as e:
            try: self.responder({"erro": str(e)}, codigo=500)
            except Exception: pass

    def do_POST(self):  self._protegido(self._post)
    def do_PATCH(self): self._protegido(self._patch)

    def _post(self):
        self.drenar()
        if self.origem_estranha():
            return self.responder({"erro": "origem não permitida"}, codigo=403)
        u = urllib.parse.urlparse(self.path)

        if u.path == "/api/enviar":
            c = self.ler_json() or {}
            ids = set(c.get("ids") or [])
            if not ids: return self.responder({"erro": "nenhuma revisão escolhida"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            n = 0
            with _trava:
                d = anotacoes()
                for ev in d["eventos"]:
                    if ev["id"] in ids and ev.get("estado_envio") != "enviado" \
                       and ev.get("estado") in ("novo", None):
                        ev["estado_envio"] = "enviado"; ev["enviado_em"] = agora
                        ev["atualizado_em"] = agora
                        anotar_historico(ev, "enviada ao Claude")
                        n += 1
                gravar_anotacoes(d)
            return self.responder({"ok": True, "enviadas": n})

        if u.path == "/api/organizar":
            c = self.ler_json() or {}
            ids = set(c.get("ids") or [])
            pri, grp = pri_pedida(c), c.get("grupo")
            if pri is not None and pri not in PRIORIDADES:
                return self.responder({"erro": "prioridade inválida"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            n = 0
            with _trava:
                d = anotacoes()
                for ev in d["eventos"]:
                    if ev["id"] not in ids: continue
                    if pri is not None and pri_de(ev) != pri:
                        anotar_historico(ev, "organizacao", f"prioridade: {pri_de(ev)} -> {pri}")
                        gravar_prioridade(ev, pri)
                    if grp is not None:
                        novo_grupo = grp or None
                        if ev.get("grupo") != novo_grupo:
                            anotar_historico(ev, "organizacao", f"grupo: {ev.get('grupo')} -> {novo_grupo}")
                            ev["grupo"] = novo_grupo
                    ev["atualizado_em"] = agora; n += 1
                gravar_anotacoes(d)
            return self.responder({"ok": True, "alteradas": n})

        # ----- revisão avulsa: criar a thread
        if u.path == "/api/thread":
            c = self.ler_json() or {}
            assunto = (c.get("assunto") or "").strip()
            texto   = (c.get("texto") or "").strip()
            if not assunto: return self.responder({"erro": "a avulsa precisa de assunto"}, codigo=400)
            if not texto:   return self.responder({"erro": "a avulsa precisa de mensagem"}, codigo=400)
            pri = pri_pedida(c)
            ctx = c.get("contexto") or None
            if ctx and (not ctx.get("de") or not ctx.get("posicoes")):
                return self.responder({"erro": "contexto sem origem ou sem mensagens"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            with _trava:
                d = anotacoes()
                ev = {"id": novo_id(), "tipo": "avulsa", "alvo_tipo": "avulso",
                      "thread_id": proximo_thread_id(d),
                      "assunto": assunto, "mensagens": [], "contexto": ctx,
                      "origem": "painel", "autor": DONO,
                      "documento": None, "section_id": None, "alvo_galeria": None,
                      "criado_em": agora, "atualizado_em": agora,
                      "estado": "novo", "estado_envio": "rascunho", "enviado_em": None,
                      "prioridade": pri if pri in PRIORIDADES else "media",
                      "grupo": (c.get("grupo") or None),
                      "texto": None, "texto_sugerido": None, "nota": None, "veredito": None,
                      "conteudo_base": None, "hash_base": None,
                      "ancora_texto": None, "ancora_hash": None, "ancora_origem": None,
                      "precisa_conferencia": False, "versoes": [],
                      "processado_em": None, "processado_por": None, "resposta_claude": None,
                      "arquivos_afetados": [], "motivo_descarte": None, "observacao_claude": None,
                      "historico": [{"quando": agora, "acao": "criada",
                                     "detalhe": f"avulsa (rascunho): {assunto}"}]}
                nova_mensagem(ev, DONO, texto, "rascunho")
                d["eventos"].append(ev)
                gravar_anotacoes(d)
            return self.responder({"ok": True, "evento": enriquecer(ev)})

        # ----- revisão avulsa: enviar o que está em rascunho
        m = re.match(r"^/api/thread/([A-Za-z0-9\-]+)/enviar$", u.path)
        if m:
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            with _trava:
                d = anotacoes()
                ev = next((x for x in d["eventos"] if x["id"] == m.group(1)), None)
                if not ev:
                    return self.responder({"erro": "revisão não existe"}, codigo=404)
                if ev.get("estado") in ("descartado", "cancelado"):
                    return self.responder({"erro": "esta revisão está " + ev["estado"] +
                                                   "; reabra antes de responder"}, codigo=409)
                r = rascunho_pendente(ev)
                if not r: return self.responder({"erro": "não há mensagem em rascunho"}, codigo=400)
                if not (r.get("texto") or "").strip():
                    return self.responder({"erro": "mensagem vazia"}, codigo=400)
                r["estado_envio"] = "enviado"; r["enviado_em"] = agora
                primeira = ev.get("estado_envio") != "enviado"
                ev["estado_envio"] = "enviado"
                ev["enviado_em"] = ev.get("enviado_em") or agora
                ev["atualizado_em"] = agora
                # responder a uma revisão já processada reabre o assunto: é
                # exatamente o caso "não me convenceu, continua comigo"
                if ev.get("estado") == "processado":
                    ev["estado"] = "novo"
                    ev["processado_em"] = None; ev["processado_por"] = None
                    anotar_historico(ev, "reaberta pelo dono", "respondeu à resposta do agente")
                desarquivar(ev)
                anotar_historico(ev, "enviada ao agente" if primeira else "o dono respondeu",
                                 r["texto"][:200])
                anotar_historico(ev, "aguardando Claude")
                gravar_anotacoes(d)
            return self.responder({"ok": True, "evento": enriquecer(ev)})

        # ----- o dono encerra um assunto que ele mesmo deu por resolvido.
        # Rota própria em vez de afrouxar o guarda genérico do PATCH: o Painel
        # continua sem poder pôr estado arbitrário, e aqui o autor fica gravado,
        # então "encerrada pelo dono" nunca se confunde com trabalho do agente.
        # ----- destacar uma mensagem, para o agente saber de qual o dono fala
        if u.path == "/api/sensiveis":
            c = self.ler_json() or {}
            alvo = (c.get("id") or "").strip()
            if not alvo:
                return self.responder({"erro": "sem id"}, 400)
            caminho = f"{DADOS}/sensiveis.json"
            # ler-alterar-gravar precisa da trava como toda escrita daqui: são
            # threads, e duas marcações ao mesmo tempo perderiam uma
            with _trava:
                try:
                    d = json.load(open(caminho, encoding="utf-8"))
                except Exception:
                    d = {"ids": []}
                ids = set(d.get("ids") or [])
                if c.get("marcar"):
                    ids.add(alvo)
                else:
                    ids.discard(alvo)
                d["ids"] = sorted(ids)
                d["atualizado"] = time.strftime("%Y-%m-%d")
                os.makedirs(DADOS, exist_ok=True)
                tmp = caminho + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(d, f, indent=1, ensure_ascii=False)
                os.replace(tmp, caminho)      # troca atomica: nunca meio-arquivo
            return self.responder({"ids": d["ids"]})

        # ----- trechos de documento que o dono tirou da frente. Só esconde na tela:
        # o .md não muda. A chave é o texto do trecho, como nas âncoras de revisão,
        # então editar o parágrafo faz ele voltar a aparecer, e isso é de propósito.
        if u.path == "/api/ocultos":
            c = self.ler_json() or {}
            doc, txt = (c.get("doc") or "").strip(), " ".join((c.get("txt") or "").split())[:400]
            sid, secao = c.get("sid"), bool(c.get("secao"))
            if not doc or not (txt or (secao and sid)):
                return self.responder({"erro": "sem doc ou trecho"}, 400)
            caminho = f"{DADOS}/ocultos.json"
            with _trava:
                try:
                    d = json.load(open(caminho, encoding="utf-8"))
                except Exception:
                    d = {"itens": []}
                if secao:
                    # a seção inteira: a chave é o id dela. Ocultá-la absorve os trechos
                    # que já estavam ocultos ali dentro, senão eles continuariam
                    # escondidos quando a seção voltasse a aparecer.
                    itens = [x for x in d.get("itens") or [] if not (x.get("doc") == doc and x.get("sid") == sid
                                                                    and (x.get("secao") or c.get("ocultar")))]
                    if c.get("ocultar"):
                        itens.append({"doc": doc, "sid": sid, "secao": True, "txt": "",
                                      "quando": time.strftime("%Y-%m-%dT%H:%M:%S")})
                else:
                    itens = [x for x in d.get("itens") or [] if x.get("secao")
                             or not (x.get("doc") == doc and x.get("txt") == txt)]
                    if c.get("ocultar"):
                        itens.append({"doc": doc, "sid": sid, "txt": txt,
                                      "quando": time.strftime("%Y-%m-%dT%H:%M:%S")})
                d["itens"] = itens
                os.makedirs(DADOS, exist_ok=True)
                tmp = caminho + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(d, f, indent=1, ensure_ascii=False)
                os.replace(tmp, caminho)
            return self.responder({"itens": d["itens"]})

        if u.path == "/api/marcar":
            c = self.ler_json() or {}
            alvo, k = c.get("id"), c.get("k")
            with _trava:
                d = anotacoes()
                ev = next((x for x in d["eventos"] if x["id"] == alvo), None)
                if not ev: return self.responder({"erro": "revisão não existe"}, codigo=404)
                fio = R.conversa(ev)
                m = next((x for x in fio if x["k"] == k), None)
                if not m: return self.responder({"erro": "mensagem não existe"}, codigo=404)
                if m.get("n") is None:
                    return self.responder({"erro": "esta linha é a revisão original, "
                                                   "não uma mensagem que dê para marcar"}, codigo=400)
                real = next(x for x in ev["mensagens"] if x["n"] == m["n"])
                real["marcada"] = not real.get("marcada")
                ev["atualizado_em"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                anotar_historico(ev, "mensagem marcada" if real["marcada"] else "marca removida",
                                 (real.get("texto") or "")[:120])
                gravar_anotacoes(d)
            return self.responder({"ok": True, "marcada": real["marcada"], "evento": enriquecer(ev)})

        if u.path == "/api/encerrar":
            c = self.ler_json() or {}
            ids = set(c.get("ids") or [])
            if not ids: return self.responder({"erro": "nenhuma revisão escolhida"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            n = 0
            with _trava:
                d = anotacoes()
                for ev in d["eventos"]:
                    if ev["id"] in ids and ev.get("estado") == "novo":
                        ev.update(estado="processado", processado_em=agora,
                                  processado_por=DONO, atualizado_em=agora)
                        anotar_historico(ev, "encerrada pelo dono")
                        n += 1
                gravar_anotacoes(d)
            return self.responder({"ok": True, "encerradas": n})

        if u.path == "/api/arquivar":
            # Arquivar é tirar da vista, não mudar o destino da revisão: `estado`
            # continua exatamente o que era. Por isso um campo próprio, e não mais
            # um valor de `estado` — misturar os dois faria "arquivada" competir
            # com "cancelada" e obrigaria a escolher uma das duas.
            # Rota própria pelo mesmo motivo de /api/encerrar: afrouxar o guarda
            # genérico do PATCH abriria junto tudo o mais que ele protege.
            c = self.ler_json() or {}
            ids = set(c.get("ids") or [])
            arquivar = bool(c.get("arquivar", True))
            if not ids: return self.responder({"erro": "nenhuma revisão escolhida"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            n = 0; recusadas = []
            with _trava:
                d = anotacoes()
                for ev in d["eventos"]:
                    if ev["id"] not in ids: continue
                    if arquivar and ev.get("estado") == "novo":
                        # conversa viva sumindo da lista é conversa esquecida
                        recusadas.append(ev["id"]); continue
                    if bool(ev.get("arquivado_em")) == arquivar: continue
                    ev["arquivado_em"] = agora if arquivar else None
                    ev["atualizado_em"] = agora
                    anotar_historico(ev, "arquivada" if arquivar else "desarquivada")
                    n += 1
                if n: gravar_anotacoes(d)
            if recusadas and not n:
                return self.responder({"erro": "só dá para arquivar conversa encerrada, "
                                               "cancelada ou descartada"}, codigo=409)
            return self.responder({"ok": True, "arquivadas": n, "recusadas": recusadas})

        if u.path == "/api/grupo":
            c = self.ler_json() or {}
            nome, antigo = (c.get("nome") or "").strip(), (c.get("renomear_de") or "").strip()
            if not nome: return self.responder({"erro": "nome vazio"}, codigo=400)
            if antigo:
                agora = time.strftime("%Y-%m-%dT%H:%M:%S")
                with _trava:
                    d = anotacoes()
                    for ev in d["eventos"]:
                        if ev.get("grupo") == antigo:
                            anotar_historico(ev, "organizacao", f"grupo: {antigo} -> {nome}")
                            ev["grupo"] = nome; ev["atualizado_em"] = agora
                    gravar_anotacoes(d)
                return self.responder({"ok": True, "grupos": sorted(grupos_em_uso(d))})
            # criar é só ecoar: o grupo passa a existir de verdade quando a
            # primeira revisão for gravada com ele. Nada a persistir aqui.
            atuais = sorted(set(grupos_em_uso(anotacoes())) | {nome})
            return self.responder({"ok": True, "grupos": atuais})

        # ----- excluir um grupo: desagrupa as revisões. NUNCA apaga revisão.
        if u.path == "/api/grupo/excluir":
            c = self.ler_json() or {}
            nome = (c.get("nome") or "").strip()
            if not nome: return self.responder({"erro": "nome vazio"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            n = 0
            with _trava:
                d = anotacoes()
                for ev in d["eventos"]:
                    if ev.get("grupo") == nome:
                        anotar_historico(ev, "organizacao", f"grupo: {nome} -> (sem grupo)")
                        ev["grupo"] = None; ev["atualizado_em"] = agora; n += 1
                d.pop("grupos", None)
                gravar_anotacoes(d)
            return self.responder({"ok": True, "desagrupadas": n,
                                   "grupos": sorted(grupos_em_uso(d))})

        if u.path != "/api/evento":
            return self.responder({"erro": "rota desconhecida"}, codigo=404)
        c = self.ler_json()
        if not c: return self.responder({"erro": "corpo inválido"}, codigo=400)
        tipo = c.get("tipo")
        if tipo not in TIPOS: return self.responder({"erro": f"tipo inválido: {tipo}"}, codigo=400)
        if c.get("veredito") not in VEREDITOS:
            return self.responder({"erro": "veredito inválido"}, codigo=400)
        agora = time.strftime("%Y-%m-%dT%H:%M:%S")
        doc, sid = c.get("documento"), c.get("section_id")
        base, h = secao_oficial(doc, sid) if doc and sid else (None, None)
        if doc and sid and base is None:
            return self.responder({"erro": "seção não encontrada"}, codigo=404)
        ev = {"id": novo_id(), "tipo": tipo, "origem": "painel", "autor": DONO,
              "documento": doc, "section_id": sid,
              "alvo_galeria": c.get("alvo_galeria"),
              "criado_em": agora, "atualizado_em": agora, "estado": "novo",
              "texto": (c.get("texto") or "").strip(),
              "texto_sugerido": c.get("texto_sugerido"),
              "conteudo_base": base, "hash_base": h,
              "ancora_texto": (c.get("ancora_texto") or None),
              "ancora_hash": (c.get("ancora_hash") or None),
              "ancora_origem": ("escolhida pelo dono no Painel" if c.get("ancora_texto") else None),
              "precisa_conferencia": False,
              "versoes": [], "nota": c.get("nota"), "veredito": c.get("veredito") or None,
              "processado_em": None, "resposta_claude": None,
              "estado_envio": "rascunho", "enviado_em": None,
              "prioridade": (pri_pedida(c) if pri_pedida(c) in PRIORIDADES else "media"),
              "grupo": (c.get("grupo") or None),
              "processado_por": None, "arquivos_afetados": [],
              "motivo_descarte": None, "observacao_claude": None,
              "historico": [{"quando": agora, "acao": "criada", "detalhe": "rascunho"}]}
        if not ev["texto"] and ev["texto_sugerido"] is None and ev["nota"] is None and not ev["veredito"]:
            return self.responder({"erro": "evento vazio"}, codigo=400)
        with _trava:
            d = anotacoes()
            d["eventos"].append(ev)
            gravar_anotacoes(d)
        return self.responder({"ok": True, "evento": ev})

    def _patch(self):
        self.drenar()
        if self.origem_estranha():
            return self.responder({"erro": "origem não permitida"}, codigo=403)
        u = urllib.parse.urlparse(self.path)

        # ----- revisão avulsa: salvar rascunho da mensagem, assunto, prioridade, grupo.
        # Salvar NUNCA envia: o rascunho fica na thread com estado_envio próprio.
        mt = re.match(r"^/api/thread/([A-Za-z0-9\-]+)$", u.path)
        if mt:
            c = self.ler_json()
            if c is None: return self.responder({"erro": "corpo inválido"}, codigo=400)
            if pri_pedida(c) is not None and pri_pedida(c) not in PRIORIDADES:
                return self.responder({"erro": "prioridade inválida"}, codigo=400)
            agora = time.strftime("%Y-%m-%dT%H:%M:%S")
            with _trava:
                d = anotacoes()
                ev = next((x for x in d["eventos"] if x["id"] == mt.group(1)), None)
                if not ev:
                    return self.responder({"erro": "revisão não existe"}, codigo=404)
                if ev.get("estado") in ("descartado", "cancelado"):
                    return self.responder({"erro": "esta revisão está " + ev["estado"] +
                                                   "; reabra antes de responder"}, codigo=409)
                if "assunto" in c:
                    novo_a = (c["assunto"] or "").strip()
                    # a avulsa precisa de assunto; as outras podem ficar sem
                    if not novo_a and ev.get("tipo") == "avulsa":
                        return self.responder({"erro": "a avulsa precisa de assunto"}, codigo=400)
                    if (novo_a or None) != ev.get("assunto"):
                        anotar_historico(ev, "título alterado",
                                         f"{ev.get('assunto') or '(sem título)'} -> {novo_a or '(sem título)'}")
                        ev["assunto"] = novo_a or None
                for k in ("prioridade", "grupo"):
                    if k in c:
                        v = c[k] or (None if k == "grupo" else "media")
                        atual = pri_de(ev) if k == "prioridade" else ev.get(k)
                        if atual != v:
                            anotar_historico(ev, "organizacao", f"{k}: {atual} -> {v}")
                        if k == "prioridade": gravar_prioridade(ev, v)
                        else: ev[k] = v
                if "rascunho" in c:
                    texto = (c["rascunho"] or "").strip()
                    r = rascunho_pendente(ev)
                    if texto and not r:
                        # numa revisão comum ainda não existe a lista; e a última
                        # mensagem enviada pode ser sintética, sem "n" para apontar
                        reais = [m for m in (ev.get("mensagens") or [])
                                 if m.get("estado_envio") == "enviado"]
                        nova_mensagem(ev, DONO, texto, "rascunho",
                                      responde_a=reais[-1]["n"] if reais else None)
                        anotar_historico(ev, "resposta em rascunho")
                    elif r and texto:
                        r["texto"] = texto; r["criado_em"] = agora
                    elif r and not texto:
                        ev["mensagens"].remove(r)
                        anotar_historico(ev, "rascunho descartado")
                ev["atualizado_em"] = agora
                gravar_anotacoes(d)
            return self.responder({"ok": True, "evento": enriquecer(ev)})

        m = re.match(r"^/api/evento/([A-Za-z0-9\-]+)$", u.path)
        if not m: return self.responder({"erro": "rota desconhecida"}, codigo=404)
        c = self.ler_json()
        if c is None: return self.responder({"erro": "corpo inválido"}, codigo=400)
        if "veredito" in c and c.get("veredito") not in VEREDITOS:
            return self.responder({"erro": "veredito inválido"}, codigo=400)
        agora = time.strftime("%Y-%m-%dT%H:%M:%S")
        with _trava:
            d = anotacoes()
            ev = next((x for x in d["eventos"] if x["id"] == m.group(1)), None)
            if not ev: return self.responder({"erro": "evento não existe"}, codigo=404)
            organizacao = {k: v for k, v in c.items() if k in ("prioridade", "grupo")}
            if "prioridade" in organizacao and organizacao["prioridade"] not in PRIORIDADES:
                return self.responder({"erro": "prioridade inválida"}, codigo=400)
            if organizacao:
                for k, v in organizacao.items():
                    atual = pri_de(ev) if k == "prioridade" else ev.get(k)
                    if atual != v:
                        anotar_historico(ev, "organizacao", f"{k}: {atual} -> {v}")
                    if k == "prioridade": gravar_prioridade(ev, v)
                    else: ev[k] = v
                ev["atualizado_em"] = agora
                if len(c) == len(organizacao):
                    gravar_anotacoes(d)
                    return self.responder({"ok": True, "evento": ev})
            campos = {k: v for k, v in c.items()
                      if k in ("texto", "texto_sugerido", "nota", "veredito", "estado")}
            muda_conteudo = any(k in campos for k in ("texto", "texto_sugerido", "nota", "veredito"))
            if muda_conteudo and ev.get("estado_envio") == "enviado":
                # a mensagem antiga mandava usar "atualizar envio", que nunca existiu
                return self.responder({"erro": "esta revisão já foi enviada ao Claude e não dá mais "
                                               "para editá-la. Responda na conversa dela para "
                                               "corrigir o rumo, ou cancele e escreva outra."}, codigo=409)
            if muda_conteudo and ev["estado"] != "novo":
                return self.responder({"erro": "só dá para editar um evento que ainda está novo; "
                                               "este está " + ev["estado"]}, codigo=409)
            if campos.get("estado") and campos["estado"] not in ("novo", "cancelado"):
                return self.responder({"erro": "o Painel só cancela ou reabre; processar é do Claude"},
                                      codigo=403)
            if muda_conteudo:
                ev.setdefault("versoes", []).append(
                    {"atualizado_em": ev["atualizado_em"], "texto": ev.get("texto"),
                     "texto_sugerido": ev.get("texto_sugerido"),
                     "nota": ev.get("nota"), "veredito": ev.get("veredito")})
            if campos.get("estado") == "novo" and ev.get("estado") in ("processado", "cancelado"):
                anotar_historico(ev, "reaberta pelo dono", "estava " + ev["estado"])
                ev["processado_em"] = None; ev["processado_por"] = None
                desarquivar(ev)
            if campos.get("estado") == "cancelado": anotar_historico(ev, "cancelada")
            if muda_conteudo: anotar_historico(ev, "editada")
            ev.update(campos); ev["atualizado_em"] = agora
            gravar_anotacoes(d)
        return self.responder({"ok": True, "evento": ev})

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        rota = urllib.parse.unquote(u.path)
        q = urllib.parse.parse_qs(u.query)
        try:
            if rota in ("/", "/index.html"):
                return self.arquivo(f"{WEB}/index.html", WEB)
            if rota.startswith("/web/"):
                return self.arquivo(f"{WEB}/{rota[5:]}", WEB)
            if rota == "/api/config":
                # a tela compara o autor de cada mensagem com a chave do dono e
                # monta classe de CSS a partir dela; sem isto o JS adivinharia
                return self.responder({"dono": DONO, "dono_nome": DONO_NOME,
                                       "agente": AGENTE})
            if rota == "/api/versao":
                return self.responder({"versao": versao_docs(), "app": versao_app()})
            if rota == "/api/indice":
                return self.responder(indice())
            if rota.startswith("/api/doc/"):
                nome = rota[len("/api/doc/"):]
                if "/" in nome or not nome.endswith(".md"):
                    return self.responder({"erro": "nome inválido"}, codigo=400)
                if not os.path.exists(f"{MD}/{nome}"):
                    return self.responder({"erro": "não existe"}, codigo=404)
                return self.responder(documento(nome))
            if rota == "/api/secao":
                doc, sid = q.get("doc", [""])[0], q.get("id", [""])[0]
                base, h = secao_oficial(doc, sid)
                if base is None: return self.responder({"erro": "não encontrada"}, codigo=404)
                return self.responder({"documento": doc, "section_id": sid,
                                       "markdown": base, "hash": h})
            if rota == "/api/busca":
                return self.responder(busca(q.get("q", [""])[0]))
            if rota == "/api/galeria":
                # Índice ausente é o estado NORMAL de quem acabou de clonar e
                # subiu o servidor na mão. Devolver 404 fazia o api() do cliente
                # lançar dentro do trocarAba, e a aba ficava em branco sem dizer
                # nada. Uma galeria vazia com o motivo é uma resposta.
                if not os.path.exists(f"{DADOS}/galeria.json"):
                    return self.responder({"gerado_em": None, "itens": [],
                                           "aviso": "nenhum índice de galeria ainda — "
                                                    "rode: python3 indexar_galeria.py"})
                return self.arquivo(f"{DADOS}/galeria.json", DADOS)
            if rota == "/api/sensiveis":
                # os itens que a tela borra por padrão, no modo público.
                # ⚠️ A marca é POR ITEM, nunca por grupo: o grupo diz de onde o
                # arquivo veio, não o que ele mostra. Borrar um grupo inteiro
                # para proteger alguns itens só torna a galeria inútil.
                try:
                    return self.responder(json.load(open(f"{DADOS}/sensiveis.json",
                                                         encoding="utf-8")))
                except Exception:
                    return self.responder({"ids": []})
            if rota == "/api/ocultos":
                try:
                    return self.responder(json.load(open(f"{DADOS}/ocultos.json", encoding="utf-8")))
                except Exception:
                    return self.responder({"itens": []})
            if rota == "/api/vigia":
                # o Painel mostra se há um Claude escutando a fila do outro lado
                try:
                    v = json.load(open(f"{DADOS}/vigia.json"))
                    idade = time.time() - v.get("visto_em", 0)
                    return self.responder({"ouvindo": bool(v.get("ativo")) and idade < 30,
                                           "ha_segundos": int(idade)})
                except Exception:
                    return self.responder({"ouvindo": False, "ha_segundos": None})

            if rota == "/api/grupos":
                c = grupos_em_uso(anotacoes())
                return self.responder({"grupos": sorted(c),
                                       "contagem": c})
            if rota == "/api/contadores":
                todos = anotacoes()["eventos"]
                # arquivada sai da conta como cancelada já saía: o número tem de
                # bater com o que a lista mostra, senão vira um enigma
                ev = [e for e in todos
                      if e.get("estado") != "cancelado" and not e.get("arquivado_em")]
                vivo = lambda e: e.get("estado") == "novo"
                return self.responder({
                    "total": len(ev),
                    "rascunhos": sum(1 for e in ev if e.get("estado_envio") == "rascunho"),
                    "enviadas": sum(1 for e in ev if e.get("estado_envio") == "enviado"),
                    "inbox": sum(1 for e in ev if e.get("estado_envio") == "enviado" and vivo(e)
                                  and aguardando(e) != DONO),
                    "processadas": sum(1 for e in ev if e.get("estado") == "processado"),
                    "alta": sum(1 for e in ev if pri_de(e) == "alta"),
                    "conferir": sum(1 for e in ev if e.get("precisa_conferencia") and vivo(e)),
                    "avulsas": sum(1 for e in ev if e.get("tipo") == "avulsa"),
                    "conversas": sum(1 for e in ev if e.get("mensagens")),
                    "aguardando_dono": sum(1 for e in ev if aguardando(e) == DONO),
                    "aguardando_agente": sum(1 for e in ev if aguardando(e) == AGENTE),
                    "arquivadas": sum(1 for e in todos if e.get("arquivado_em"))})
            if rota == "/api/eventos":
                dados = anotacoes()
                est = q.get("estado", [None])[0]
                ev = [enriquecer(e) for e in dados["eventos"] if not est or e["estado"] == est]
                return self.responder({"total": len(dados["eventos"]), "eventos": ev})
            if rota.startswith("/thumb/"):
                return self.arquivo(f"{DADOS}/thumbs/{os.path.basename(rota[7:])}",
                                    f"{DADOS}/thumbs", cache=True)
            if rota.startswith("/midia/"):
                return self.arquivo(f"{OUT}/{rota[7:]}", OUT, cache=True)
            return self.responder({"erro": "rota desconhecida"}, codigo=404)
        except BrokenPipeError:
            pass
        except Exception as e:
            self.responder({"erro": str(e)}, codigo=500)

if __name__ == "__main__":
    srv = ThreadingHTTPServer((ENDERECO, PORTA), Painel)
    print(f"Painel de Controle  ->  http://{ENDERECO}:{PORTA}")
    if ENDERECO != "127.0.0.1":
        print(f"  ATENÇÃO: escutando em {ENDERECO}, não só no localhost.")
        print(f"  Não há senha: quem alcançar esta porta lê tudo e escreve como {DONO!r}.")
    print(f"  documentos: {MD}")
    print(f"  anotações:  {DADOS}")
    print(f"  dono:       {DONO!r} (na tela: {DONO_NOME})")
    print("  O servidor nunca escreve nos .md.")
    try: srv.serve_forever()
    except KeyboardInterrupt: print("\nparado")
