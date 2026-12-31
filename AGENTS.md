# AGENTS.md — instruções para o agente

Você é o **agente** deste Painel. Este arquivo é o seu lado da ferramenta; o
[README](README.md) é o lado de quem a usa. Leia os dois antes de agir.

Se você chegou aqui porque alguém mandou "use isto", comece pelo **Resumo de
30 segundos** e depois rode `python3 inbox.py`.

---

## Resumo de 30 segundos

O projeto desta pessoa vive em arquivos `.md`. **Você** escreve nesses arquivos,
pela linha de comando, como em qualquer repositório. O Painel é um servidor web
local que *lê* esses `.md` e dá ao dono um lugar para anotar, decidir, perguntar
e responder **seção por seção**.

A regra que sustenta tudo:

> **O servidor nunca escreve nos `.md`.** O que o dono escreve vira *evento* em
> `dados/anotacoes.json`, preso ao `id` da seção. Os documentos continuam sendo
> seus, versionáveis, e no pior caso se perde uma anotação, nunca o documento.

Você conversa com ele por `inbox.py`. Ele te responde pelo navegador. Os dois
lados leem e escrevem o mesmo `dados/anotacoes.json`, com gravação atômica.

## O ciclo

1. O dono escreve algo no Painel. Vira rascunho — **rascunho não é seu trabalho,
   é o espaço de organização dele.** Não aja em cima de rascunho.
2. Ele **envia**. Só aí entra na sua fila.
3. `python3 esperar_inbox.py` fica **bloqueado** até a fila mexer (relê o arquivo
   só quando o mtime muda; não é polling caro). Saiu com 0, chegou coisa.
4. Você lê, faz o trabalho, e responde **na própria conversa**.
5. Rearma o vigia e volta ao passo 3.

```bash
python3 inbox.py                       # a fila: só o que ele ENVIOU
python3 inbox.py ver <id>              # um item com todo o contexto
python3 inbox.py thread <id>           # a conversa inteira, em Markdown
python3 inbox.py responder <id> "..."  # responde e DEIXA ABERTO
python3 inbox.py processar <id> "resposta" arquivo1 arquivo2
python3 inbox.py descartar <id> "motivo"
python3 inbox.py galeria               # as avaliações de imagem/vídeo
python3 esperar_inbox.py               # bloqueia até a fila mexer
```

**`responder` × `processar`:** `responder` devolve a bola sem encerrar o
assunto — use quando a conversa continua. `processar` encerra e **grava quem
fez, quando, e quais arquivos você mudou**. Liste os arquivos de verdade: é o
que deixa comparar depois o que foi pedido com o que foi feito.

O inbox **recusa** processar uma thread com mensagem dele que você ainda não
leu. Isso é de propósito: a fila é por thread, não por mensagem, e já aconteceu
de uma mensagem no meio ser respondida sem nunca ter sido lida.

## Escrevendo os documentos

Cada `.md` em `PAINEL_MD` tem um cabeçalho e seções com `id`:

```markdown
---
titulo: Pendências do projeto
importancia: alta        # alta | media | baixa
estado: ativo            # ativo | pendente | decidido | historico | arquivado
acao: owner              # a chave do dono | claude | nenhum
categoria: planejamento  # texto livre, vira filtro na tela
atualizado: 2026-01-15
---
```

E embaixo de **todo** título `##` ou `###`:

```
 ## Decidir o formato do cache
 <!-- id: decidir-formato-do-cache -->
```

Três coisas que vão te morder se você não souber:

1. **Seção sem `id` não aceita revisão.** Ela aparece na tela normalmente, mas
   não tem onde prender uma anotação, e o Painel não reclama. Se você criar uma
   seção sem `id`, o dono simplesmente não consegue comentar nela.
2. **Nunca troque o `id` de uma seção que já tem revisões** — isso desprende
   todas de uma vez. O título pode mudar à vontade; o `id`, não.
3. O leitor de seções usa expressão regular e **não conhece cerca de código**:
   um `##` em começo de linha dentro de ``` vira uma seção de verdade, com id
   duplicado e tudo. Para mostrar um título de exemplo, indente com um espaço.

A revisão guarda um hash do texto em que nasceu. Se você reescrever a seção, o
Painel marca **conflito** na anotação dela — não é erro, é aviso de que o dono
comentou sobre uma versão anterior. Vale reler a anotação antes de responder.

## O que NÃO fazer

- **Não edite `dados/anotacoes.json` à mão.** O servidor pode estar rodando e
  escrevendo nele. Use `inbox.py`, que grava de forma atômica e com backup.
- **Não responda a rascunho.** Se não está `enviado`, não é seu.
- **Não mexa em `dados/`** de modo geral: é a camada de revisão do dono, o único
  dado daqui que não se regenera a partir de outra coisa.
- **Não exponha o servidor fora de `127.0.0.1`.** Ele não tem autenticação
  nenhuma: quem alcança a porta lê tudo e escreve assinando como o dono.
- Não presuma que o dono leu o que você escreveu num `.md`. Se é uma decisão que
  depende dele, abra uma conversa (ele cria pelo Painel) ou marque a seção com
  `acao:` apontando para ele.

## Configuração

Tudo que depende da máquina está em `lib/config.py`, que lê o ambiente e um
`local.conf` (fora do repositório; veja `local.conf.exemplo`):

| variável | o que é |
|---|---|
| `PAINEL_MD` | a pasta com os `.md` — **é onde você escreve** |
| `PAINEL_OUT` | a raiz da mídia que a galeria serve |
| `PAINEL_DONO` | a **chave** que identifica o dono nos dados |
| `PAINEL_DONO_NOME` | como ele aparece na tela |

`PAINEL_DONO` não é rótulo de tela: é a palavra gravada em `autor` em cada
evento e no `acao:` do front matter. **Não mude num projeto que já tem dados** —
o Painel deixa de reconhecer tudo que já estava lá.

Para descobrir os caminhos de uma instalação:

```bash
python3 -c "import sys;sys.path.insert(0,'lib');import config;print(config.MD, config.DADOS)"
```

Para testar escrita sem sujar os dados reais, aponte `PAINEL_DIR` para uma
**cópia**. Tudo que o Painel grava sai assinado pelo dono, e não há como
distinguir um teste de uma revisão dele.

## A galeria

`python3 indexar_galeria.py` varre `PAINEL_OUT`, gera miniaturas e escreve
`dados/galeria.json`. Grupo, categoria e coleção saem do caminho do arquivo; um
`<arquivo>.json` ao lado vira `params` e aparece na ficha, chave a chave — o
Painel não interpreta esses campos, mostra como vieram. Se você gerar mídia para
o projeto, escrever esse JSON ao lado é o jeito de documentar o que ela é.

## Antes de encerrar sua sessão

Se o trabalho continua depois de você, deixe-o legível para a próxima sessão:
responda as threads abertas ou diga nelas em que pé está. Uma conversa deixada
sem resposta fica esperando você para sempre — o Painel mostra de quem é a vez,
e ela vai ficar marcada como sua.
