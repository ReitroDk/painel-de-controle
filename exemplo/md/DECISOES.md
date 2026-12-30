---
titulo: Decisões tomadas
importancia: media
estado: decidido
acao: nenhum
categoria: registro
atualizado: 2026-01-15
---
# Decisões tomadas

*Documento de exemplo, conteúdo fictício.*

O que já foi decidido e **por quê**. O motivo importa mais que a decisão: sem
ele, daqui a três meses ninguém sabe se a decisão ainda vale, e a discussão
recomeça do zero.

---

## A licença é MIT
<!-- id: a-licenca-e-mit -->

Permissiva e curta. O objetivo é que qualquer um possa usar e adaptar sem
precisar de advogado; não há patente a proteger nem interesse em obrigar quem
modifica a abrir o código.

## O cache não é parte da API
<!-- id: o-cache-nao-e-parte-da-api -->

O formato do cache pode mudar em qualquer versão, sem aviso. Quem quiser os
dados usa a exportação, não o cache.

A razão é uma só: no dia em que alguém depender do formato do cache, ele vira um
contrato público, e trocá-lo passa a quebrar o programa dos outros.

### O que conta como exportação
<!-- id: o-que-conta-como-exportacao -->

Uma subseção (`###`) também leva `id` e também recebe revisão. Sem o `id`, a
seção aparece na tela mas não tem onde prender uma anotação.
