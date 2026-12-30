---
titulo: O formato que o Painel lê
importancia: alta
estado: ativo
acao: nenhum
categoria: referencia
atualizado: 2026-01-15
---
# O formato que o Painel lê

Este documento descreve o formato **e é um exemplo dele**. Compare o que está na
tela com o arquivo em `exemplo/md/FORMATO.md`.

---

## O cabeçalho do documento
<!-- id: o-cabecalho-do-documento -->

As primeiras linhas do arquivo, entre duas linhas de `---`, são `chave: valor`:

```
---
titulo: O formato que o Painel lê
importancia: alta
estado: ativo
acao: nenhum
categoria: referencia
atualizado: 2026-01-15
---
```

Os valores que o Painel entende:

| campo | valores |
|---|---|
| `titulo` | texto livre |
| `importancia` | `alta`, `media`, `baixa` |
| `estado` | `ativo`, `pendente`, `decidido`, `historico`, `arquivado` |
| `acao` | a chave do dono, `claude`, ou `nenhum` |
| `categoria` | texto livre; vira filtro na tela |
| `atualizado` | data, `AAAA-MM-DD` |

O campo `acao` diz **de quem é a vez**. O valor do dono é a sua chave
`PAINEL_DONO` — nos exemplos aqui, `owner`.

## O id de cada seção
<!-- id: o-id-de-cada-secao -->

Cada título `##` ou `###` leva um comentário HTML logo abaixo:

```
 ## O id de cada seção
 <!-- id: o-id-de-cada-secao -->
```

(as duas linhas acima aparecem indentadas de propósito — veja o aviso no fim
desta seção.)

**Esse id é o que prende a anotação à seção.** Uma seção sem id aparece na tela
normalmente, mas não aceita revisão — e o Painel não avisa, ela só não tem o
botão. É o erro mais comum ao escrever um documento novo.

O id não pode mudar depois. Trocar o id de uma seção que já tem revisões
desprende todas elas de uma vez.

⚠️ **Cerca de código não protege.** O leitor de seções varre o texto cru com uma
expressão regular e não sabe o que é bloco de código: um `##` em começo de linha
dentro de ``` vira uma seção de verdade, com id e tudo. Para mostrar um título
de exemplo, indente a linha com um espaço.

### Metadados por seção
<!-- id: metadados-por-secao | importancia: baixa -->

O mesmo comentário aceita mais campos, separados por `|`:

```
<!-- id: metadados-por-secao | importancia: baixa | acao: claude -->
```

Valem só para aquela seção e sobrescrevem os do documento. Esta subseção é
`importancia: baixa`, enquanto o documento é `alta`.

## Quem escreve nos .md
<!-- id: quem-escreve-nos-md -->

**O servidor nunca escreve nestes arquivos.** Quem escreve é o agente, pela linha
de comando; o Painel só lê. O que o dono escreve no Painel vira *evento* em
`dados/anotacoes.json`, preso ao id da seção — nunca uma alteração no `.md`.

Essa separação é o que torna o Painel seguro de usar sobre um projeto vivo: no
pior caso ele perde anotação, nunca o documento.
