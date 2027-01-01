---
titulo: Tarefas
importancia: alta
estado: ativo
acao: nenhum
categoria: planejamento
atualizado: 2026-01-15
---
# Tarefas

*Documento de exemplo. A aba **tarefas** lê este arquivo: cada `##` é um grupo e
cada `###` é uma tarefa. O `acao` do comentário diz de quem é a vez, o `link`
aponta para a seção de outro documento, e o texto da seção é a explicação que
abre no ▸.*

---

## Esperando o dono
<!-- id: esperando-o-dono -->

### Decidir entre SQLite e índice à parte para o cache
<!-- id: decidir-cache | acao: owner | link: PENDENCIAS.md#decidir-formato-do-cache -->
As duas opções estão na tabela do documento. A segunda é mais barata de escrever
e mais cara de manter — índice derivado que se grava é índice que um dia diverge.

### Escolher o que fazer com os feeds que nunca mais respondem
<!-- id: feeds-mortos | acao: owner -->
Sumir da lista, ficar marcado em cinza, ou perguntar. Não há resposta técnica:
depende de quantos feeds mortos você tolera ver.

## Esperando o agente
<!-- id: esperando-o-agente -->

### Tratar feed quebrado sem descartar a atualização inteira
<!-- id: feed-quebrado | acao: claude | link: PENDENCIAS.md#rever-feed-quebrado -->
Guardar o erro por feed, mostrar na lista que aquele feed tem problema, e
continuar tentando com intervalo crescente.

## Feitas
<!-- id: feitas -->

### Escolher a licença
<!-- id: licenca-feita | acao: nenhum | link: DECISOES.md#a-licenca-e-mit -->
MIT. O grupo "Feitas" vem fechado e não entra no contador da aba.
