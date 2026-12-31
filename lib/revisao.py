"""A conversa de uma revisão — a mesma leitura para o Painel e para o inbox.py.

Uma revisão comum nasceu com um texto do dono e, quando processada, ganhou uma
`resposta_claude`. A avulsa nasceu já com uma lista `mensagens`. Para responder e
continuar em qualquer uma das duas, a tela precisa de uma coisa só: uma lista de
mensagens em ordem.

Essa lista é DERIVADA, não gravada. `texto`, `nota`, `veredito`, `texto_sugerido`
e `resposta_claude` continuam onde sempre estiveram — nada foi migrado, nada foi
reescrito. O que veio depois vive em `mensagens`. Aqui os dois viram um só fio.
"""
from config import DONO, AGENTE


def _msg(autor, texto, criado, enviado, estado_envio, origem, n=None, responde_a=None):
    return {"n": n, "autor": autor, "texto": texto or "", "criado_em": criado,
            "enviado_em": enviado, "estado_envio": estado_envio,
            "responde_a": responde_a, "origem": origem}

def abertura(ev):
    """o texto com que a revisão nasceu, montado a partir dos campos originais"""
    p = []
    if ev.get("texto"): p.append(ev["texto"])
    if ev.get("nota") is not None: p.append(f"nota {ev['nota']}")
    if ev.get("veredito"): p.append(f"veredito: {ev['veredito'].replace('_', ' ')}")
    if ev.get("texto_sugerido") is not None:
        p.append("texto sugerido:\n" + ev["texto_sugerido"])
    leg = ev.get("legado") or {}
    linhas = (leg.get("linhas_adicionadas") or []) + (leg.get("linhas_removidas") or [])
    if not p and linhas: p.append("\n".join(linhas))
    return "\n\n".join(p)

def conversa(ev):
    """a revisão inteira como um fio de mensagens, da mais antiga para a mais nova"""
    fio = []
    if ev.get("tipo") != "avulsa":
        # a avulsa não tem abertura sintética: ela já nasce em mensagens, e o
        # processar dela grava a última palavra como mensagem de verdade
        fio.append(_msg(DONO, abertura(ev), ev.get("criado_em"), ev.get("enviado_em"),
                        ev.get("estado_envio") or "rascunho", "revisao"))
        if ev.get("resposta_claude"):
            quando = ev.get("resposta_claude_em") or ev.get("processado_em")
            fio.append(_msg(AGENTE, ev["resposta_claude"], quando, quando,
                            "enviado", "resposta_claude"))
        if ev.get("motivo_descarte"):
            fio.append(_msg(AGENTE, "descartada: " + ev["motivo_descarte"],
                            ev.get("processado_em"), ev.get("processado_em"),
                            "enviado", "descarte"))
    for m in ev.get("mensagens") or []:
        fio.append(dict(m, origem=m.get("origem") or "mensagem"))
    for i, m in enumerate(fio, 1): m["k"] = i
    return fio

def enviadas(ev):
    return [m for m in conversa(ev) if m.get("estado_envio") == "enviado"]

def aguardando(ev):
    """de quem é a vez. Derivado do estado mais o autor da última mensagem
    ENVIADA — nunca gravado, porque campo derivado que se grava um dia diverge."""
    if ev.get("estado") in ("descartado", "cancelado"): return "ninguem"
    env = enviadas(ev)
    if not env: return "ninguem"                      # ainda rascunho do dono
    if ev.get("estado") == "processado": return "ninguem"
    return AGENTE if env[-1]["autor"] == DONO else DONO

def rascunho_pendente(ev):
    """a mensagem que o dono está escrevendo e ainda não enviou (no máximo uma).
    Só vale para as de verdade: a abertura sintética não é rascunho editável aqui."""
    for m in ev.get("mensagens") or []:
        if m.get("estado_envio") == "rascunho" and m["autor"] == DONO: return m
    return None

def alvo(ev):
    """de onde a revisão veio — documento, imagem, ou nada (avulsa)"""
    if ev.get("documento"):
        return ev["documento"] + (" › " + ev["section_id"] if ev.get("section_id") else "")
    if ev.get("alvo_galeria"):
        return "galeria › " + (ev["alvo_galeria"].get("nome") or ev["alvo_galeria"].get("id") or "?")
    return "" if ev.get("tipo") == "avulsa" else "(projeto)"

def marcadas(ev):
    """as mensagens que o dono destacou para o agente olhar"""
    return [m for m in conversa(ev) if m.get("marcada")]

def contexto_de(ev, todos):
    """as mensagens que outra revisão trouxe como contexto.

    Guarda-se só a referência — id da origem e as posições —, nunca cópia do
    texto. Mensagem não é editável, então a posição é estável, e assim não
    existe uma segunda versão do mesmo texto para divergir da primeira."""
    c = ev.get("contexto") or {}
    if not c.get("de"): return None
    fonte = next((x for x in todos if x["id"] == c["de"]), None)
    if not fonte: return {"origem": c["de"], "perdida": True, "mensagens": []}
    fio = conversa(fonte)
    return {"origem": c["de"], "rotulo": rotulo(fonte),
            "thread_id": fonte.get("thread_id"), "perdida": False,
            "mensagens": [m for m in fio if m["k"] in set(c.get("posicoes") or [])]}

def rotulo(ev):
    """como a revisão se chama. O título é opcional e vale para qualquer tipo:
    o dono pode batizar uma revisão de documento se quiser achá-la depois."""
    if ev.get("assunto"): return ev["assunto"]
    if ev.get("tipo") == "avulsa": return "(sem assunto)"
    return alvo(ev) or "(projeto)"
