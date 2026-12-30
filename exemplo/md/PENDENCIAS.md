---
titulo: Pendências do projeto — lista única
importancia: alta
estado: ativo
acao: owner
categoria: planejamento
atualizado: 2026-01-15
---
# Pendências do projeto — lista única

*Documento de exemplo. O conteúdo é fictício: serve para mostrar o formato que o
Painel lê e para dar onde clicar numa cópia recém-clonada.*

O Painel abre neste arquivo por padrão, quando existe um `PENDENCIAS.md`.

---

## Decidir o formato do cache
<!-- id: decidir-formato-do-cache -->

Hoje o leitor guarda cada feed como um JSON solto em `cache/`. Funciona, mas a
cada abertura o programa lê os 200 arquivos para montar a lista — e a lista é a
primeira coisa que aparece na tela.

As duas saídas na mesa:

| opção | abertura | custo |
|---|---|---|
| um SQLite só | rápida, uma consulta | uma dependência a mais |
| índice à parte, JSON por feed | rápida, se o índice não divergir | o índice pode mentir |

A segunda é mais barata de escrever e mais cara de manter: índice derivado que
se grava é índice que um dia diverge do que ele indexa. Fica a pergunta aberta
de qual escolher — é uma decisão do dono, não do agente.

## Rever o tratamento de feed quebrado
<!-- id: rever-feed-quebrado | importancia: media | acao: claude -->

Esta seção tem metadados próprios, que sobrescrevem os do documento: ela é de
importância `media` (o documento é `alta`) e a ação é do agente, `claude`.

Quando um feed devolve XML inválido, o programa descarta a atualização inteira e
não diz nada. O usuário vê uma lista que simplesmente parou de crescer.

O que precisa acontecer:

1. guardar o erro por feed, com a hora da última tentativa boa;
2. mostrar na lista que aquele feed está com problema;
3. continuar tentando, com intervalo crescente.

```python
# o estado do feed deixa de ser só "tem itens / não tem"
estado = {"ultimo_ok": "2026-01-14T22:10:00", "erro": "XML inválido na linha 3"}
```

## Escolher a licença
<!-- id: escolher-licenca | estado: decidido -->

Decidido: MIT. A discussão está em `DECISOES.md`.
