# Painel de Controle

Uma ferramenta local para **tocar um projeto junto com um agente de IA**, usando
arquivos Markdown como fonte única.

O projeto vive em `.md`. O agente escreve neles pela linha de comando. O Painel
lê esses arquivos, mostra seção por seção, e deixa o dono do projeto **anotar,
decidir, perguntar e responder em cima de cada seção** — sem nunca tocar no
conteúdo. O agente lê essas anotações por um inbox de linha de comando e
responde na mesma conversa.

A separação é o ponto inteiro da ferramenta:

> **O servidor nunca escreve nos `.md`.** Quem escreve é o agente. O que o dono
> escreve vira *evento* em `dados/anotacoes.json`, preso ao id da seção.

No pior caso o Painel perde uma anotação. Nunca o documento.

Nasceu de um problema concreto: um projeto que ficou grande demais para caber na
memória de uma conversa. O projeto para o qual foi escrito tem **69 documentos e
866 seções**, e a camada de revisão acumulou **152 eventos** — 115 mensagens do
dono, 144 respostas do agente, 20 conversas com ida e volta de verdade.

---

## ⚠️ Segurança: leia antes de rodar

**O Painel não tem autenticação.** Não tem senha, não tem usuário, não tem
sessão. Quem alcança a porta:

- lê todos os seus documentos, suas anotações e sua galeria;
- escreve revisões **assinadas como você** — o servidor não tem como distinguir
  você de qualquer outra coisa que mande um POST.

Por isso o padrão é escutar **só em `127.0.0.1`**, e mudar isso é deliberado
(`PAINEL_BIND`). Antes de mudar, entenda que você está entregando leitura e
escrita a todo mundo que alcançar aquela porta. Numa rede doméstica isso inclui
qualquer aparelho dela; na internet, qualquer um.

Se precisar alcançar o Painel de outra máquina, prefira um túnel SSH a abrir a
porta:

```bash
ssh -N -L 8765:127.0.0.1:8765 voce@a-maquina-do-painel
```

Assim o Painel continua escutando só o localhost dele, e quem autentica é o SSH.

Uma consequência menos óbvia: o Painel serve `PAINEL_OUT` inteiro em `/midia/`.
Aponte essa variável para onde está a sua mídia, não para a raiz do projeto.

---

## O ciclo, em quatro passos

1. **O dono escreve** no Painel — uma nota numa seção, uma dúvida, uma decisão.
   Vira um evento, ainda rascunho. Rascunho não é trabalho de ninguém.
2. **Ele envia.** Aí o evento entra na fila do agente.
3. **O agente acorda.** `esperar_inbox.py` fica bloqueado até a fila mexer —
   não é polling caro: ele relê o arquivo só quando o mtime muda. Chegou algo,
   ele sai com 0 e imprime o que chegou.
4. **O agente responde** na própria conversa (`responder`, que mantém o assunto
   aberto) ou **encerra** (`processar`, que grava quem fez, quando, e quais
   arquivos mudaram). E rearma o vigia.

A interface do agente é linha de comando, sem HTML para interpretar:

```bash
python3 inbox.py                       # a fila: só o que o dono enviou
python3 inbox.py ver <id>              # um item com todo o contexto
python3 inbox.py thread <id>           # a conversa inteira, em Markdown
python3 inbox.py responder <id> "..."  # responde sem encerrar
python3 inbox.py processar <id> "..." arquivo1 arquivo2
python3 inbox.py descartar <id> "motivo"
python3 esperar_inbox.py               # bloqueia até a fila mexer
```

`processar` registrar os arquivos tocados é o que deixa comparar, depois, o que
foi pedido com o que foi feito.

> **Para o agente:** [`AGENTS.md`](AGENTS.md) é o manual do outro lado, escrito
> para ser lido por uma IA. Entregue o repositório ao seu agente e peça para ele
> ler esse arquivo — ele sai sabendo operar o Painel sem você explicar nada.

---

## Como roda

Precisa de **Python 3**:

```bash
pip install -r requirements.txt
```

E então:

```bash
bash iniciar.sh
```

Abre em <http://127.0.0.1:8765>. Sem configurar nada ele mostra os documentos de
`exemplo/md/` e monta a galeria com as imagens de `exemplo/midia/`, para você ver
o formato funcionando e ter onde clicar.

Para apontar para o seu projeto:

```bash
cp local.conf.exemplo local.conf
```

O `local.conf` não vai para o repositório — é onde ficam os caminhos da sua
máquina. As opções estão comentadas lá dentro; as que importam:

| variável | o que é |
|---|---|
| `PAINEL_MD` | a pasta com os `.md` que o Painel lê |
| `PAINEL_OUT` | a raiz da mídia que a galeria serve |
| `PAINEL_DONO` | a **chave** que identifica você nos dados |
| `PAINEL_DONO_NOME` | como você aparece na tela |
| `PAINEL_BIND` | endereço de escuta — leia o aviso acima |

Qualquer uma também vale como variável de ambiente, que ganha do arquivo.

### Sobre `PAINEL_DONO`

Não é só o rótulo da tela. É a palavra gravada em `autor` em cada evento, a que
aparece no `acao:` do front matter dos `.md`, e a que decide de quem é a vez numa
conversa. **Escolha uma vez, no começo.** Trocá-la num projeto que já tem
revisões faz o Painel não reconhecer nada do que já estava gravado.

---

## O formato dos documentos

Um cabeçalho no topo do arquivo, e um `id` embaixo de cada título de seção:

```markdown
---
titulo: Pendências do projeto
importancia: alta
estado: ativo
acao: owner
categoria: planejamento
atualizado: 2026-01-15
---
# Pendências do projeto

Texto de abertura.
```

E cada seção:

```
 ## Decidir o formato do cache
 <!-- id: decidir-formato-do-cache -->
```

**Esse `id` é o que prende a anotação à seção.** Uma seção sem id aparece na
tela, mas não aceita revisão — e o Painel não reclama, ela só não tem o botão.
É o erro mais comum ao escrever um documento novo. A revisão também guarda um
hash do texto em que nasceu, para avisar quando o conteúdo mudou embaixo dela.

`exemplo/md/FORMATO.md` descreve o formato inteiro e é, ele mesmo, um exemplo
dele: abra o Painel e compare a tela com o arquivo.

## A galeria

Uma aba para percorrer uma coleção de imagens e vídeos, dar nota de 0 a 10,
marcar um veredito (manter / remover / revisar depois / destaque) e deixar
observação — tudo guardado como evento, igual às revisões de documento.

```bash
python3 indexar_galeria.py
```

Varre `PAINEL_OUT`, gera as miniaturas e escreve `dados/galeria.json`. Rodar de
novo só refaz o que mudou. O `iniciar.sh` roda sozinho na primeira vez.

Dos caminhos sai a organização: para `retratos/2026/praia/ana.jpg`, o **grupo** é
`retratos`, a **categoria** é `praia` e a **coleção** é `ana` — os três viram
filtros, e abrir um item mostra os outros da mesma coleção. Um
`<arquivo>.json` ao lado (ou um `metadados.json` na pasta) entra na ficha do
item, chave a chave: **o Painel não interpreta esses campos, mostra como vieram.**
É o que faz a galeria servir para qualquer coleção, e não só para a que ela foi
escrita.

Itens marcados como sensíveis aparecem borrados por padrão, com um "👁 mostrar"
por item — para dar para abrir a galeria em lugar público.

---

## O que tem onde

```
servidor.py          o servidor (http.server da biblioteca padrão, sem framework)
iniciar.sh           sobe, reinicia se já havia um, mostra o endereço
inbox.py             o lado do agente: a fila, ler, responder, encerrar
esperar_inbox.py     bloqueia até a fila mexer
indexar_galeria.py   varre a mídia e monta o índice da galeria
lib/config.py        toda a configuração que depende da máquina
lib/docmeta.py       lê o front matter e as seções dos .md
lib/revisao.py       monta a conversa de uma revisão a partir dos eventos
web/                 a interface (um .html, um .js, um .css — sem build)
exemplo/             documentos e mídia fictícios, e o script que gerou a mídia
dados/               SEUS dados; fora do repositório pelo .gitignore
```

Python puro: fora o `Markdown` para renderizar e o `Pillow` para as miniaturas,
é tudo biblioteca padrão. Sem framework, sem build, sem node_modules.

O `dados/` guarda `anotacoes.json` (as revisões), `backups/` (rotativo, 40
cópias) e `thumbs/`. O `anotacoes.json` é o único arquivo daqui que não dá para
regerar a partir de outra coisa — é o que o Painel protege com escrita atômica e
backup a cada gravação.

## O que ele não é

- **Não é a UI de um produto.** Mostra caminho de arquivo, log e estado interno
  de propósito. É ferramenta de quem constrói, não de quem usa.
- **Não é multiusuário.** Um dono, um agente. E, sem autenticação, não tem como
  ser outra coisa.
- **Não é um orquestrador de muitos agentes.** O trabalho que ele carrega é
  contextual — "esse botão está grudado naquele" —, e a conversa por seção é
  justamente o que dá esse contexto. A ferramenta serve a uma linha de conversa,
  não a um enxame.

## Limites conhecidos

- O leitor de seções varre o texto cru com uma expressão regular e **não conhece
  cerca de código**: um `##` em começo de linha dentro de ``` vira uma seção de
  verdade. Para mostrar um título de exemplo, indente a linha com um espaço.
- Um `id` repetido no mesmo documento confunde as anotações das duas seções.
- O id de um item da galeria vem do caminho do arquivo: mover o arquivo
  desprende as avaliações dele.

## Créditos

**Este programa foi escrito inteiramente pelo Claude** (Anthropic), ao longo de
muitas sessões de trabalho — não uma, várias, cada uma retomando o que a
anterior deixou. Nenhuma linha de código aqui foi escrita à mão por uma pessoa.

[@ReitroDk](https://github.com/ReitroDk) dirigiu: pediu as funcionalidades,
revisou, usou a ferramenta todo dia num projeto de verdade e achou boa parte dos
bugs que estão consertados aqui — inclusive um botão que nunca tinha funcionado
desde o dia em que foi escrito.

Os comentários do código registram as decisões de propósito, e é por isso que
são tantos: o que um programa faz dá para ler no programa, mas *por que* ele faz
assim, não. Eles são o que permite a próxima sessão continuar de onde a anterior
parou, em vez de refazer o raciocínio do zero — e é também o que torna este
repositório legível para quem chegar agora.

## Licença

MIT — veja [LICENSE](LICENSE).
