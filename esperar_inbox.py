#!/usr/bin/env python3
"""Bloqueia até aparecer movimento na fila do Claude. Não é polling caro:
relê o JSON só quando o mtime muda.

  python3 esperar_inbox.py [--max-horas 8] [--intervalo 5]

Sai com 0 e imprime o que chegou assim que a fila ganha algum item.

Se JÁ houver item na fila quando o comando sobe, ele retorna na hora. Isso é
de propósito: o Claude só arma o vigia depois de esvaziar a fila, então item
aqui quer dizer que o dono escreveu enquanto o agente trabalhava — com o vigia
fora do ar. Tratar isso como "já conhecido" deixa a mensagem parada sem acordar
ninguém, que foi um bug real.

O que conta como movimento:
  * revisão nova enviada ao agente;
  * resposta do dono numa conversa que estava com ele — isso devolve a bola e
    recoloca a revisão na fila.

O que NÃO conta, de propósito:
  * rascunho salvo (é espaço pessoal do dono, não trabalho do agente);
  * nota da galeria que ele ainda não enviou;
  * prioridade, grupo, cancelamento, reabertura sem mensagem.

Sai com 2 no limite de tempo, para quem chamou saber que é hora de rearmar.
"""
import json, os, sys, time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import revisao as R
from config import DADOS as _DADOS, DONO

# o mesmo arquivo que o Painel e o inbox usam. PAINEL_DADOS aponta para uma
# CÓPIA quando se quer testar sem tocar no de verdade.
P = os.path.join(_DADOS, "anotacoes.json")

def fila(caminho=P):
    try:
        d = json.load(open(caminho))
    except Exception:
        return None                      # gravação no meio do caminho; tenta de novo
    # mesma definição de fila do inbox.py, arquivada inclusive — se as duas
    # divergirem, o vigia acorda para um item que a fila não mostra, ou pior,
    # deixa de acordar para um que ela mostra
    return {e["id"]: e for e in d["eventos"]
            if e.get("estado_envio") == "enviado" and e.get("estado") == "novo"
            and not e.get("arquivado_em")
            and R.aguardando(e) != DONO}

def descrever(e):
    if e.get("tipo") == "avulsa":
        return f"[AVULSA] {e.get('assunto')}"
    alvo = R.rotulo(e)
    n = len(R.enviadas(e))
    return f"[{(e.get('tipo') or '?').upper()}] {alvo}" + (f"  ({n} mensagens)" if n > 2 else "")

BATIDA = os.path.join(os.path.dirname(P), "vigia.json")

def bater(ativo=True):
    """marca no disco que o vigia está de pé. O Painel lê isso e mostra se o
    o agente está ouvindo — sem esse sinal, o dono escreveria na thread sem saber
    que ninguém está do outro lado."""
    try:
        tmp = BATIDA + ".tmp"
        with open(tmp, "w") as fh:
            json.dump({"ativo": ativo, "pid": os.getpid(),
                       "visto_em": time.time()}, fh)
        os.replace(tmp, BATIDA)
    except Exception:
        pass

def arg(nome, padrao):
    if nome not in sys.argv: return padrao
    i = sys.argv.index(nome) + 1
    if i >= len(sys.argv):
        sys.exit(f"{nome} precisa de um valor. Ex.: {nome} {padrao}")
    try:
        return type(padrao)(sys.argv[i])
    except ValueError:
        sys.exit(f"{nome} precisa de um número, e veio {sys.argv[i]!r}")

if __name__ == "__main__":
    limite   = arg("--max-horas", 8.0) * 3600
    intervalo = arg("--intervalo", 5.0)
    inicio = time.time()

    atual = fila()
    while atual is None:
        time.sleep(0.5); atual = fila()

    # Se já há item esperando, retorna NA HORA. O Claude só arma o vigia depois
    # de esvaziar a fila; item aqui significa que o dono escreveu enquanto o
    # Claude trabalhava e o vigia estava fora do ar. Tratar isso como "já
    # conhecido" era um buraco: a mensagem ficava parada sem acordar ninguém.
    if atual:
        print(f"JÁ HAVIA {len(atual)} item(ns) na fila ao armar o vigia — "
              f"chegou enquanto o Claude trabalhava\n")
        for i, e in atual.items():
            print("  " + descrever(e)); print(f"     id: {i}")
        print("\nAbra com: python3 inbox.py  (ou thread <id>)")
        bater(False)
        sys.exit(0)

    conhecidos = set(atual)
    mtime = os.path.getmtime(P)
    print(f"esperando movimento na inbox — fila vazia, "
          f"limite de {limite/3600:.0f}h", flush=True)

    bater()
    while time.time() - inicio < limite:
        time.sleep(intervalo)
        bater()
        try:
            m = os.path.getmtime(P)
        except OSError:
            continue
        if m == mtime:
            continue                      # ninguém escreveu; nem abre o arquivo
        mtime = m
        nova = fila()
        if nova is None:
            continue
        chegou = [i for i in nova if i not in conhecidos]
        if chegou:
            print(f"\nMOVIMENTO NA INBOX — {len(chegou)} item(ns) novo(s) "
                  f"às {time.strftime('%H:%M:%S')}\n")
            for i in chegou:
                print("  " + descrever(nova[i]))
                print(f"     id: {i}")
            print(f"\n{len(nova)} na fila no total. "
                  f"Abra com: python3 inbox.py  (ou thread <id>)")
            bater(False)          # acordei: até o Claude rearmar, ninguém ouve
            sys.exit(0)
        conhecidos = set(nova)            # saiu item da fila: acompanha sem acordar

    bater(False)
    print(f"limite de {limite/3600:.0f}h sem movimento — rearme se ainda quiser esperar")
    sys.exit(2)
