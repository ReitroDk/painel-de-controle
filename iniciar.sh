#!/bin/bash
# Painel de Controle — sobe o servidor e mostra o endereço.
#
# Uso:  bash iniciar.sh [porta]          (padrão: 8765)
#
# ⚠️  O Painel NÃO TEM SENHA. Quem alcança a porta lê tudo e escreve revisões
#     assinadas como o dono. Por isso o padrão é 127.0.0.1 e só: expor em outro
#     endereço (PAINEL_BIND) é decisão explícita de quem roda, e só faz sentido
#     numa rede em que todo mundo já poderia ler esses arquivos de qualquer jeito.
#
# A configuração fica em local.conf, ao lado deste script — veja
# local.conf.exemplo. Esse arquivo não vai para o repositório: é nele que ficam
# os caminhos da sua máquina.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"

# shellcheck source=/dev/null
[ -f "$DIR/local.conf" ] && . "$DIR/local.conf"

PORTA="${1:-${PAINEL_PORTA:-8765}}"
LOG="${PAINEL_LOG:-$DIR/logs/painel.log}"
mkdir -p "$(dirname "$LOG")"

PID=$(ss -ltnp 2>/dev/null | grep ":$PORTA " | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)
if [ -n "$PID" ]; then
  echo "já havia um painel na porta $PORTA (pid $PID); reiniciando"
  kill "$PID"; sleep 1
fi

# Primeira vez: sem índice de galeria, monta um. Sem isto a aba da galeria
# nasceria vazia num clone recém-feito, sem dizer o que fazer a respeito.
# Onde fica dados/ é o config que sabe (ele lê o local.conf e o PAINEL_DIR);
# chutar "$DIR/dados" aqui erraria justamente quando PAINEL_DIR aponta para uma
# cópia, que é o caso para o qual essa variável existe.
DADOS=$(python3 -c "import sys;sys.path.insert(0,'$DIR/lib');import config;print(config.DADOS)" 2>/dev/null || echo "$DIR/dados")
if [ ! -f "$DADOS/galeria.json" ]; then
  python3 "$DIR/indexar_galeria.py" 2>&1 | sed 's/^/  galeria: /'
fi

# Gancho opcional: um projeto pode ter o seu próprio jeito de montar a galeria,
# ou algo a rodar antes de subir. Quem não tem, não precisa de nada.
if [ -n "${PAINEL_PRE:-}" ]; then
  # shellcheck disable=SC2086
  $PAINEL_PRE >/dev/null 2>&1 || echo "aviso: PAINEL_PRE falhou; subindo assim mesmo"
fi

setsid nohup python3 "$DIR/servidor.py" "$PORTA" > "$LOG" 2>&1 < /dev/null &
sleep 2
if ss -ltn 2>/dev/null | grep -q ":$PORTA "; then
  echo "Painel de Controle no ar:  http://${PAINEL_BIND:-127.0.0.1}:$PORTA"
  [ -n "${PAINEL_BIND:-}" ] && [ "${PAINEL_BIND:-}" != "127.0.0.1" ] && \
    echo "  ATENÇÃO: fora do localhost e sem senha."
else
  echo "não subiu — veja $LOG"; tail -5 "$LOG"
fi
