#!/usr/bin/env python3
"""Leitura e escrita dos metadados dos documentos do Painel.

Cada .md na pasta de documentos pode ter:
  - um cabeçalho YAML simples no topo (metadados do documento)
  - um comentário <!-- id: ... | chave: valor -->  logo abaixo de cada título de seção

Os dois são invisíveis no HTML renderizado. Este módulo é a única peça que sabe
ler e escrever esse formato — todo o resto (painel, conversores) importa daqui.
"""
import re, os, unicodedata

from config import DONO, AGENTE

CAMPOS_DOC = ("titulo", "importancia", "estado", "acao", "categoria", "atualizado")
IMPORTANCIA = ("alta", "media", "baixa")
ESTADO      = ("ativo", "pendente", "decidido", "historico", "arquivado")
# de quem é a vez de agir numa seção. "usuario" de propósito não entra: esse
# termo é do usuário final do produto, não de quem toca o projeto.
ACAO        = (DONO, AGENTE, "nenhum")

def slug(texto, limite=48):
    t = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    t = re.sub(r"[^a-zA-Z0-9]+", "-", t).strip("-").lower()
    return t[:limite].strip("-") or "secao"

def ler(caminho):
    """-> (meta: dict, corpo: str). Sem cabeçalho, meta vem vazio."""
    bruto = open(caminho, encoding="utf-8").read()
    m = re.match(r"^---\n(.*?)\n---\n", bruto, re.S)
    if not m: return {}, bruto
    meta = {}
    for linha in m.group(1).split("\n"):
        if ":" in linha:
            k, v = linha.split(":", 1)
            meta[k.strip()] = v.strip()
    return meta, bruto[m.end():]

def montar(meta, corpo):
    cab = "---\n" + "".join(f"{k}: {meta[k]}\n" for k in CAMPOS_DOC if k in meta) + "---\n"
    return cab + corpo

def escrever(caminho, meta, corpo):
    """Só grava se o conteúdo mudou de verdade.

    Gravar por gravar move o mtime, e o campo `atualizado` sai do mtime — então
    rodar o aplicador de metadados carimbava a data de hoje em todos os .md na
    execução seguinte, mesmo nos que ninguém tocou. A tela "alterado
    recentemente" ficava inútil e a data mentia para o dono.
    -> True se gravou."""
    novo = montar(meta, corpo)
    try:
        if open(caminho, encoding="utf-8").read() == novo: return False
    except FileNotFoundError:
        pass
    open(caminho, "w", encoding="utf-8").write(novo)
    return True

def secoes(corpo):
    """-> [ {nivel, titulo, id, meta, inicio, fim, texto} ] a partir dos títulos ## e ###."""
    marcas = [(m.start(), m) for m in re.finditer(r"^(#{2,3})\s+(.+?)\s*$", corpo, re.M)]
    out = []
    for i, (ini, m) in enumerate(marcas):
        fim = marcas[i+1][0] if i+1 < len(marcas) else len(corpo)
        bloco = corpo[ini:fim]
        c = re.search(r"<!--\s*id:\s*([^|\s]+)(.*?)-->", bloco)
        meta = {}
        if c:
            for par in c.group(2).split("|"):
                if ":" in par:
                    k, v = par.split(":", 1); meta[k.strip()] = v.strip()
        out.append({"nivel": len(m.group(1)), "titulo": m.group(2).strip(),
                    "id": c.group(1) if c else None, "meta": meta,
                    "inicio": ini, "fim": fim, "texto": bloco})
    return out

def herdar(meta_doc, meta_sec):
    """metadados efetivos de uma seção: os dela sobrescrevem os do documento"""
    fora = {k: v for k, v in meta_doc.items() if k in ("importancia", "estado", "acao", "categoria")}
    fora.update(meta_sec)
    return fora
