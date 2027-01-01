#!/usr/bin/env python3
"""Inbox do agente — a fila de revisões que o dono ENVIOU.

É o outro lado do Painel: o dono escreve na tela, o agente lê e responde por
aqui. Rascunho dele não aparece: é espaço pessoal de organização, não trabalho
do agente. Mesma fonte de dados do Painel (dados/anotacoes.json), com gravação
atômica, porque os dois escrevem no mesmo arquivo.

  python3 inbox.py                      lista a fila (só o que o dono enviou)
  python3 inbox.py ver <id>             abre um item com todo o contexto
  python3 inbox.py galeria              avaliações de imagem/vídeo, com os metadados
  python3 inbox.py rascunhos            espia os rascunhos (NÃO é fila; só consulta)
  python3 inbox.py processar <id> "resposta" [arquivo1 arquivo2 ...]
  python3 inbox.py descartar <id> "motivo"

  conversas (thread estilo e-mail; a avulsa não tem documento de origem):
  python3 inbox.py threads [--todas]    as conversas abertas e de quem é a vez
  python3 inbox.py thread <id>          a conversa inteira, em Markdown
  python3 inbox.py responder <id> "texto"   responde SEM encerrar o assunto
  python3 inbox.py nova "assunto" "texto" [grupo]   abre uma conversa nova, do agente para o dono

`thread` e `responder` valem para QUALQUER revisão, não só a avulsa: o texto
original do dono e a `resposta_claude` antiga entram no fio como as primeiras
mensagens. Isso é derivado na leitura — nada foi migrado no arquivo.

O Markdown da thread é gerado na hora, a partir do JSON. Ele não é gravado em
lugar nenhum de propósito: o JSON é a única fonte editável, e um .md paralelo
viraria uma segunda verdade divergindo da primeira.
"""
import json, sys, os, time, shutil, textwrap, fcntl, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import revisao as R
from config import DADOS as _DADOS, DONO, DONO_NOME, AGENTE

# O caminho sai de `config`, que é quem sabe: ele lê o ambiente e o local.conf.
# Uma fonte só para o caminho, e é a mesma que o servidor usa.
P       = os.path.join(_DADOS, "anotacoes.json")
BACKUPS = os.path.join(_DADOS, "backups")

def pri(e):
    """a prioridade do evento. O Painel passou a gravar `prioridade`; os eventos
    de antes podem ter `prioridade_<dono>`, que não foi migrado: lê-se os dois."""
    return e.get("prioridade") or e.get(f"prioridade_{DONO}") or "media"

def ler():
    """Arquivo ausente é o estado NORMAL de uma instalação nova: o dono ainda não
    escreveu nada. O servidor já devolvia a estrutura vazia nesse caso; aqui
    estourava FileNotFoundError, e o lado-agente ficava inutilizável até alguém
    abrir o Painel e criar a primeira revisão."""
    try:
        return json.load(open(P))
    except FileNotFoundError:
        return {"versao": 3, "eventos": []}

def gravar(d):
    os.makedirs(BACKUPS, exist_ok=True)
    if os.path.exists(P):     # não há o que salvar antes da primeira gravação
        shutil.copy2(P, f"{BACKUPS}/anotacoes-{time.strftime('%Y%m%d-%H%M%S')}.json")
    d["atualizado"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    # .tmp de nome ÚNICO: este arquivo e o do servidor se chamavam igual, e um
    # renomeava o que o outro ainda estava escrevendo
    fd, tmp = tempfile.mkstemp(dir=_DADOS, prefix=".anotacoes-", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(d, fh, ensure_ascii=False, indent=1); fh.flush(); os.fsync(fh.fileno())
    os.replace(tmp, P)

aguardando = R.aguardando

def nao_lidas(e):
    """mensagens do dono que o agente ainda não exibiu por inteiro.

    Sem isto dá para responder uma thread sem ter lido tudo: a fila é por
    thread, não por mensagem, então a resposta do Claude tira a thread da fila
    mesmo que uma mensagem no meio nunca tenha sido lida. Não é hipótese:
    aconteceu, e a mensagem perdida só apareceu semanas depois."""
    return [m for m in (e.get("mensagens") or [])
            if m.get("autor") == DONO and m.get("estado_envio") == "enviado"
            and not m.get("lida_por_claude")]

def marcar_lidas(e):
    n = 0
    for m in nao_lidas(e):
        m["lida_por_claude"] = time.strftime("%Y-%m-%dT%H:%M:%S"); n += 1
    return n

def exigir_leitura(e, acao):
    pend = nao_lidas(e)
    if not pend: return False
    print(f"RECUSADO: há {len(pend)} mensagem(ns) do dono que você ainda não leu.\n")
    for m in pend:
        print(f"  #{m['n']} de {m.get('enviado_em','?')[11:]}: {textwrap.shorten(m['texto'], 90)}")
    print(f"\nRode antes:  python3 inbox.py thread {e['id']}")
    print(f"Sem isso, {acao} tiraria a thread da fila com mensagem por ler.")
    return True

def fila(d):
    """o que espera trabalho do agente. Thread cuja bola está com o dono sai:
    já respondi e o assunto continua aberto esperando ele, não mim.

    Arquivada também sai. Hoje isso é redundante — só se arquiva o que já está
    fechado, e fechado nunca está na fila —, mas a fila é lida por um vigia que
    acorda uma sessão: se um dia der para arquivar algo aberto, o custo do
    esquecimento aqui é alto e o da linha a mais é zero."""
    return [e for e in d["eventos"]
            if e.get("estado_envio") == "enviado" and e.get("estado") == "novo"
            and not e.get("arquivado_em")
            and R.aguardando(e) != DONO]

def achar(d, ident):
    for e in d["eventos"]:
        if e["id"] == ident or e["id"].endswith(ident): return e
    return None

def item_galeria(alvo):
    """os metadados do item que a avaliação aponta — sem isso o agente não sabe
    o que ela julga"""
    try:
        g = json.load(open(os.path.join(_DADOS, "galeria.json")))
    except Exception:
        return None
    for i in g["itens"]:
        if i["id"] == (alvo or {}).get("id") or i["arquivo"] == (alvo or {}).get("arquivo"):
            return i
    return None

def resumo_galeria(e):
    i = item_galeria(e.get("alvo_galeria"))
    linhas = []
    if e.get("nota") is not None: linhas.append(f"nota {e['nota']}")
    if e.get("veredito"):         linhas.append(f"veredito: {e['veredito']}")
    if e.get("texto"):            linhas.append(e["texto"])
    if not i:
        linhas.append("(não achei este item no índice da galeria — rode indexar_galeria.py)")
        return linhas
    linhas.append(f"arquivo: {i.get('caminho_real') or i.get('arquivo')}")
    # `modelo` e `ramo` são os nomes antigos de `colecao` e `grupo`
    cab = " · ".join(x for x in (
        i.get("colecao") or i.get("modelo"), i.get("tipo"),
        "/".join(y for y in (i.get("grupo") or i.get("ramo"), i.get("categoria")) if y),
        f"{i['segundos']} s" if i.get("segundos") else None) if x)
    if cab: linhas.append(cab)
    # O índice é um JSON que qualquer indexador pode ter escrito, então um
    # campo numérico pode chegar como texto. Mostrar o que der e seguir vale
    # mais que derrubar a listagem inteira por causa de um "12.5s".
    def medida(chave, molde, escala=1):
        v = i.get(chave)
        if not v: return None
        try: return molde.format(float(v) / escala)
        except (TypeError, ValueError): return f"{chave}: {v}"
    medidas = " · ".join(x for x in (
        f"{i['largura']}x{i['altura']}" if i.get("largura") else None,
        medida("duracao", "{:.1f} s"),
        medida("bytes", "{:.1f} MB", 1048576)) if x)
    if medidas: linhas.append(medidas)
    # o resto como veio. O inbox não sabe o que são esses campos, pela mesma
    # razão que a tela não sabe: eles são de quem montou o índice, não daqui.
    for k, v in (i.get("params") or {}).items():
        if v is None or v == "" or v == [] or v == {}: continue
        if isinstance(v, bool):   v = "sim" if v else "não"
        elif isinstance(v, list): v = ", ".join(str(x) for x in v)
        elif isinstance(v, dict): v = json.dumps(v, ensure_ascii=False)
        linhas.append(f"  {str(k).replace('_', ' ')}: {v}")
    return linhas

def galeria(d, so_enviadas=True):
    evs = [e for e in d["eventos"] if e.get("alvo_galeria")
           and (not so_enviadas or e.get("estado_envio") == "enviado")]
    if not evs:
        print("nenhuma avaliação de galeria" + (" enviada" if so_enviadas else "")); return
    for e in evs:
        alvo = (e.get("alvo_galeria") or {}).get("nome", "?")
        print(f"\n  {e['id']:26s} {alvo}   [{e.get('estado_envio')}/{e.get('estado')}]")
        for l in resumo_galeria(e): print(f"     {l}")

def rascunhos(d):
    r = [e for e in d["eventos"] if e.get("estado_envio") == "rascunho" and e.get("estado") == "novo"]
    print(f"{len(r)} rascunhos do dono — NÃO são fila de trabalho, só consulta\n")
    for e in r:
        alvo = e.get("documento") or ("galeria/" + (e.get("alvo_galeria") or {}).get("nome", "?"))
        marcas = " ".join(x for x in (
            "CONFERIR" if e.get("precisa_conferencia") else "",
            f"pri:{pri(e)}" if pri(e) != "media" else "",
            f"grupo:{e['grupo']}" if e.get("grupo") else "") if x)
        print(f"  {e['id']:26s} {e['tipo']:16s} {alvo}  {marcas}")
        if e.get("ancora_texto"):
            print(f"     responde a: {textwrap.shorten(e['ancora_texto'], 100)}")
        print(f"     {textwrap.shorten(e.get('texto') or '', 110)}\n")

def markdown_thread(e, novas=()):
    """a conversa como Markdown. Gerada na hora; a fonte continua sendo o JSON."""
    L = [f"# {R.rotulo(e)}", ""]
    if e.get("thread_id"): L.append(f"Thread: {e['thread_id']}  ·  id: {e['id']}")
    else:                  L.append(f"id: {e['id']}  ·  tipo: {e.get('tipo')}")
    if e.get("ancora_texto"):
        L.append("Responde ao trecho: " + textwrap.shorten(e["ancora_texto"], 160))
    L.append(f"Criada em: {e.get('criado_em')}")
    if e.get("grupo"):               L.append(f"Grupo: {e['grupo']}")
    L.append(f"Prioridade do dono: {pri(e)}")
    vez = R.aguardando(e)
    L.append("Estado: " + ("encerrada (" + e.get("estado") + ")" if vez == "ninguem" and
                           e.get("estado") != "novo" else
                           {AGENTE: "aguardando o agente", DONO: f"aguardando {DONO_NOME}"}.get(vez, "rascunho")))
    ctx = R.contexto_de(e, _todos)
    if ctx:
        if ctx["perdida"]:
            L.append(f"> contexto trazido de {ctx['origem']} — origem não encontrada")
        else:
            L.append(f"### Contexto trazido de «{ctx['rotulo']}» ({ctx.get('thread_id') or ctx['origem']})")
            L.append("")
            for m in ctx["mensagens"]:
                L.append(f"> **{m['autor'].capitalize()}** — {(m.get('enviado_em') or '')[:16].replace('T',' ')}")
                for linha in (m.get("texto") or "").split("\n"):
                    L.append("> " + linha)
                L.append("")
            L.append("*(referência, não cópia: o original vive na revisão de origem)*")
        L.append("")
    L.append("")
    for m in R.conversa(e):
        if m.get("estado_envio") != "enviado":
            L.append(f"## (rascunho de {m['autor']} — ainda não enviado)")
        else:
            marca = "  ← NÃO LIDA" if m.get("n") in novas else ""
            if m.get("marcada"): marca += "   ★ MARCADA PELO DONO"
            L.append(f"## {m['autor'].capitalize()} — {(m.get('enviado_em') or '').replace('T', ' ')}{marca}")
        if m.get("responde_a"): L.append(f"*em resposta à mensagem {m['responde_a']}*")
        if m.get("origem") == "descarte": L.append("*(descarte registrado antes da conversa existir)*")
        L.append("")
        L.append(m.get("texto") or "")
        L.append("")
    return "\n".join(L)

def threads(d, so_abertas=True):
    """conversas: a avulsa e qualquer revisão que já teve ida e volta"""
    ts = [e for e in d["eventos"] if e.get("tipo") == "avulsa" or e.get("mensagens")]
    # arquivada some das conversas abertas; com --todas ela aparece, marcada
    if so_abertas: ts = [e for e in ts if e.get("estado") == "novo"
                         and e.get("estado_envio") == "enviado"
                         and not e.get("arquivado_em")]
    if not ts:
        print("nenhuma conversa" + (" aberta" if so_abertas else "")); return
    for e in ts:
        vez = R.aguardando(e)
        marca = "[AVULSA]" if e.get("tipo") == "avulsa" else "[" + (e.get("tipo") or "?").upper() + "]"
        if e.get("arquivado_em"): marca += " [ARQUIVADA]"
        print(f"\n{marca} {R.rotulo(e)}")
        print(f"{'Thread: ' + e['thread_id'] + '   ' if e.get('thread_id') else ''}id: {e['id']}")
        env = R.enviadas(e)
        pend, marc = nao_lidas(e), R.marcadas(e)
        print(f"Mensagens: {len(env)}   Última: {env[-1]['autor'] if env else '—'}"
              + (f"   NÃO LIDAS: {len(pend)}" if pend else "")
              + (f"   ★ {len(marc)} MARCADA(S)" if marc else ""))
        print("Aguardando: " + ({AGENTE: "o agente", DONO: DONO_NOME}.get(vez) or "—"))
        marcas = " ".join(x for x in (
            f"pri:{pri(e)}" if pri(e) != "media" else "",
            f"grupo:{e['grupo']}" if e.get("grupo") else "",
            f"estado:{e['estado']}" if e.get("estado") != "novo" else "") if x)
        if marcas: print(marcas)

_todos = []          # preenchido no __main__; resolve o contexto trazido de outra revisão

def ver_thread(d, ident):
    e = achar(d, ident)
    if not e: print("não achei"); return
    novas = {m["n"] for m in nao_lidas(e)}
    print(markdown_thread(e, novas))
    if marcar_lidas(e):
        gravar(d)
        print(f"\n({len(novas)} mensagem(ns) marcada(s) como lida(s))")

def responder(d, ident, texto):
    """responde SEM encerrar: o assunto continua aberto, a bola passa para o dono"""
    e = achar(d, ident)
    if not e: print("não achei"); return
    if e.get("estado_envio") != "enviado":
        print("esta revisão ainda é rascunho do dono — não respondo"); return
    if e.get("estado") != "novo":
        print(f"esta revisão está {e['estado']}; reabra antes de acrescentar mensagem"); return
    if exigir_leitura(e, "responder"): return
    agora = time.strftime("%Y-%m-%dT%H:%M:%S")
    env = [m for m in (e.get("mensagens") or []) if m.get("estado_envio") == "enviado"]
    e.setdefault("mensagens", []).append(
        {"n": len(e["mensagens"]) + 1, "autor": "claude", "texto": texto,
         "criado_em": agora, "enviado_em": agora, "estado_envio": "enviado",
         "responde_a": env[-1]["n"] if env else None})
    e["atualizado_em"] = agora
    e.setdefault("historico", []).append({"quando": agora, "acao": "Claude respondeu",
                                          "detalhe": texto[:200]})
    e["historico"].append({"quando": agora, "acao": "aguardando o dono"})
    gravar(d)
    print(f"{e.get('thread_id') or e['id']} respondida — continua aberta, aguardando o dono")

def nova(d, assunto, texto, grupo=None):
    """Uma avulsa que nasce do AGENTE, para quando o dono pede "me manda isso por
    escrito para a gente discutir". Até aqui só ele abria conversa; o agente só
    respondia. A forma é a mesma que o servidor cria em /api/thread, com a
    primeira mensagem já enviada e de autoria do agente — então a vez, que é
    derivada da última mensagem enviada, já nasce com o dono."""
    import hashlib
    agora = time.strftime("%Y-%m-%dT%H:%M:%S")
    n = 0
    for e in d["eventos"]:
        t = e.get("thread_id") or ""
        if t.startswith("avulsa-"):
            try: n = max(n, int(t.split("-")[1]))
            except ValueError: pass
    ev = {"id": "ev-" + time.strftime("%Y%m%d-%H%M%S") + "-" + hashlib.sha1(str(time.time_ns()).encode()).hexdigest()[:4],
          "tipo": "avulsa", "alvo_tipo": "avulso", "thread_id": f"avulsa-{n + 1:05d}",
          "assunto": assunto, "contexto": None, "origem": "inbox", "autor": AGENTE,
          "documento": None, "section_id": None, "alvo_galeria": None,
          "criado_em": agora, "atualizado_em": agora,
          "estado": "novo", "estado_envio": "enviado", "enviado_em": agora,
          "prioridade": "media", "grupo": grupo or None,
          "texto": None, "texto_sugerido": None, "nota": None, "veredito": None,
          "conteudo_base": None, "hash_base": None,
          "ancora_texto": None, "ancora_hash": None, "ancora_origem": None,
          "precisa_conferencia": False, "versoes": [],
          "processado_em": None, "processado_por": None, "resposta_claude": None,
          "arquivos_afetados": [], "motivo_descarte": None, "observacao_claude": None,
          "mensagens": [{"n": 1, "autor": AGENTE, "texto": texto, "criado_em": agora, "enviado_em": agora,
                         "estado_envio": "enviado", "responde_a": None}],
          "historico": [{"quando": agora, "acao": "criada", "detalhe": f"avulsa do agente: {assunto}"},
                        {"quando": agora, "acao": "aguardando o dono"}]}
    d["eventos"].append(ev)
    gravar(d)
    print(f"{ev['thread_id']} ({ev['id']}) aberta — aguardando o dono")

def listar(d):
    f = fila(d)
    if not f: print("fila vazia — nada enviado esperando"); return
    print(f"{len(f)} na fila do Claude\n")
    for e in f:
        if e.get("tipo") == "avulsa":
            rotulo = f"[AVULSA] {e.get('assunto')}"
            marcas = ""
        else:
            rotulo = e.get("documento") or ("galeria/" + (e.get("alvo_galeria") or {}).get("nome", "?"))
            marcas = " ".join(x for x in (
                "CONFERIR" if e.get("precisa_conferencia") else "",
                "CONFLITO" if e.get("conflito") else "",
                f"grupo:{e['grupo']}" if e.get("grupo") else "") if x)
        print(f"  {e['id']:26s} {e['tipo']:16s} {rotulo}")

        # Uma revisão comum também vira conversa, quando o dono responde depois da
        # primeira resposta. O resumo de mensagens valia SÓ para a avulsa, então a
        # fila mostrava a nota original — de meses atrás — e nenhum sinal de que
        # havia mensagem nova, nem de quantas estavam sem ler. Dava para responder
        # sem nunca ver o que ele tinha acabado de dizer.
        if e.get("mensagens"):
            env = [m for m in e["mensagens"] if m.get("estado_envio") == "enviado"]
            pend, marc = nao_lidas(e), R.marcadas(e)
            print(f"     {'thread ' + e['thread_id'] if e.get('thread_id') else 'conversa'}"
                  f"  ·  {len(env)} mensagem(ns)  ·  aguardando Claude"
                  + (f"  ·  {len(pend)} NÃO LIDA(S)" if pend else "")
                  + (f"  ·  ★ {len(marc)} MARCADA(S)" if marc else "")
                  + (f"  ·  {marcas}" if marcas else ""))
            print(f"     {textwrap.shorten(env[-1]['texto'] if env else '', 110)}\n")
            continue

        print(f"     enviada {e.get('enviado_em','?')}  {marcas}")
        print(f"     {textwrap.shorten(e.get('texto') or '', 110)}\n")

def ver(d, ident):
    e = achar(d, ident)
    if not e: print("não achei"); return
    print(json.dumps({k: v for k, v in e.items() if k != "legado"}, ensure_ascii=False, indent=1))
    if e.get("alvo_galeria"):
        print("\n--- a amostra que esta avaliação julga ---")
        for l in resumo_galeria(e): print("  " + l)
    if e.get("conteudo_base"):
        print("\n--- oficial que o dono estava vendo ---\n" + e["conteudo_base"][:2500])

def processar(d, ident, resposta, arquivos):
    e = achar(d, ident)
    if not e: print("não achei"); return
    if e.get("estado_envio") != "enviado":
        print("esta revisão ainda é rascunho do dono — não processo"); return
    if exigir_leitura(e, "processar"): return
    agora = time.strftime("%Y-%m-%dT%H:%M:%S")
    if e.get("tipo") == "avulsa" or e.get("mensagens"):
        # numa thread, encerrar também é falar: a última palavra entra como mensagem,
        # senão o dono abriria a conversa e veria só um carimbo de "processada".
        # Vale também para a revisão que já virou conversa (o dono respondeu depois
        # da primeira resposta): gravar em `resposta_claude` SOBRESCREVIA a resposta
        # anterior, e o fio a mostrava antes da pergunta que ela respondia.
        env = [m for m in e.get("mensagens", []) if m.get("estado_envio") == "enviado"]
        e.setdefault("mensagens", []).append(
            {"n": len(e["mensagens"]) + 1, "autor": "claude", "texto": resposta,
             "criado_em": agora, "enviado_em": agora, "estado_envio": "enviado",
             "responde_a": env[-1]["n"] if env else None, "encerra": True})
    else:
        # a primeira resposta a uma revisão ainda sem conversa. A hora vai num campo
        # próprio porque reabrir limpa `processado_em`, e o fio ficava sem data.
        e.update(resposta_claude=resposta, resposta_claude_em=agora)
    e.update(estado="processado", processado_em=agora, processado_por="claude",
             arquivos_afetados=list(arquivos))
    e.setdefault("historico", []).append({"quando": agora, "acao": "encerrada por Claude",
                                          "detalhe": resposta[:200]})
    gravar(d)
    print(f"{e['id']} encerrada por Claude")

def descartar(d, ident, motivo):
    e = achar(d, ident)
    if not e: print("não achei"); return
    agora = time.strftime("%Y-%m-%dT%H:%M:%S")
    e.update(estado="descartado", processado_em=agora, processado_por="claude",
             motivo_descarte=motivo)
    e.setdefault("historico", []).append({"quando": agora, "acao": "descartada", "detalhe": motivo})
    gravar(d)
    print(f"{e['id']} descartada")

if __name__ == "__main__":
    # A MESMA trava de arquivo do servidor (servidor.py, _TravaDados). Tomada
    # antes do ler() e segura até o processo sair: ler-alterar-gravar tem de ser
    # uma coisa só, ou a gravação do Painel no meio do caminho é apagada por
    # esta, e a desta pela do Painel. Os comandos daqui são curtos.
    os.makedirs(_DADOS, exist_ok=True)
    _trava_fh = open(os.path.join(_DADOS, ".anotacoes.trava"), "w")
    fcntl.flock(_trava_fh, fcntl.LOCK_EX)
    d = ler()
    _todos = d["eventos"]          # para resolver referências de contexto
    cmd = sys.argv[1] if len(sys.argv) > 1 else "listar"
    if cmd == "listar":         listar(d)
    elif cmd == "ver":          ver(d, sys.argv[2])
    elif cmd == "galeria":      galeria(d, so_enviadas=("--todas" not in sys.argv))
    elif cmd == "rascunhos":    rascunhos(d)
    elif cmd == "processar":    processar(d, sys.argv[2], sys.argv[3], sys.argv[4:])
    elif cmd == "descartar":    descartar(d, sys.argv[2], sys.argv[3])
    elif cmd == "threads":      threads(d, so_abertas=("--todas" not in sys.argv))
    elif cmd == "thread":       ver_thread(d, sys.argv[2])
    elif cmd == "responder":    responder(d, sys.argv[2], sys.argv[3])
    elif cmd == "nova":         nova(d, sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
    else: print(__doc__)
