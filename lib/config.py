#!/usr/bin/env python3
"""Configuração do Painel: tudo que depende da máquina em que ele roda.

Nada aqui tem caminho ou nome fixo. O padrão é funcionar numa cópia recém-clonada
do repositório, mostrando os documentos de `exemplo/md/`; quem já tem um projeto
de verdade aponta as variáveis para ele.

A configuração vem de duas fontes, nesta ordem de precedência:
  1. o ambiente;
  2. `local.conf`, na raiz do painel (não vai para o repositório).

O arquivo é lido AQUI, e não só pelo iniciar.sh, de propósito: `revisao.py` e
`docmeta.py` são importados também por scripts de linha de comando que ninguém
sobe pelo iniciar.sh. Se a chave do dono viesse só do ambiente, esses scripts
rodariam com o padrão `owner`, não reconheceriam o autor de nenhum evento já
gravado e passariam a errar de quem é a vez — calados.

  PAINEL_DIR    a própria pasta do painel (padrão: a pasta deste arquivo).
                Serve para subir uma segunda instância sobre uma CÓPIA dos dados.
  PAINEL_MD     a pasta com os .md que o Painel lê (padrão: exemplo/md/)
  PAINEL_OUT    a raiz da mídia que a galeria serve (padrão: exemplo/midia/)
  PAINEL_DADOS  onde o Painel grava as anotações (padrão: PAINEL_DIR/dados)
  PAINEL_BIND   endereço de escuta (padrão: 127.0.0.1 — veja o aviso no README)
  PAINEL_DONO   a CHAVE que identifica o dono nos dados (padrão: "owner")
  PAINEL_DONO_NOME  como o dono aparece na tela (padrão: a chave, capitalizada)

Sobre PAINEL_DONO: não é só o rótulo da tela. É a palavra gravada em cada evento
(`autor`, `processado_por`), a que aparece no `acao:` do front matter dos .md e a
que o inbox usa para saber de quem é a vez. Mudá-la num projeto que já tem dados
faz o Painel não reconhecer o que já estava lá — escolha uma vez, no começo.
"""
import os, re, shlex

AQUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def _do_arquivo(caminho):
    """lê as linhas `export CHAVE=valor` do local.conf.

    É um subconjunto deliberado de shell: só atribuição literal, sem expandir
    variável nem rodar comando. O mesmo arquivo é lido pelo iniciar.sh, que o
    carrega como shell de verdade — por isso aqui não se inventa sintaxe nova."""
    fora = {}
    try:
        with open(caminho, encoding="utf-8") as fh:
            for linha in fh:
                m = re.match(r"\s*(?:export\s+)?(PAINEL_[A-Z_]+)\s*=\s*(.*)", linha)
                if not m: continue
                try: valor = (shlex.split(m.group(2)) or [""])[0]
                except ValueError: continue
                fora[m.group(1)] = valor
    except OSError:
        pass
    return fora

_ARQUIVO = _do_arquivo(os.path.join(AQUI, "local.conf"))

def opc(chave, padrao=None):
    """o ambiente ganha do arquivo; o arquivo ganha do padrão"""
    return os.environ.get(chave) or _ARQUIVO.get(chave) or padrao

PAINEL = opc("PAINEL_DIR", AQUI)
DADOS  = opc("PAINEL_DADOS", os.path.join(PAINEL, "dados"))
WEB    = os.path.join(PAINEL, "web")
MD     = opc("PAINEL_MD",  os.path.join(AQUI, "exemplo", "md"))
OUT    = opc("PAINEL_OUT", os.path.join(AQUI, "exemplo", "midia"))

ENDERECO = opc("PAINEL_BIND", "127.0.0.1")

DONO      = opc("PAINEL_DONO", "owner")
DONO_NOME = opc("PAINEL_DONO_NOME", DONO.capitalize())
AGENTE    = "claude"          # o outro lado da conversa: quem escreve nos .md
