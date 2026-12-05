#!/data/data/com.termux/files/usr/bin/bash
# Arranca FizzleBot en Termux (Android) y lo vuelve a levantar si se cae.
#
#   ./scripts/termux-start.sh              en primer plano: ves los logs y el QR (Ctrl+C para salir)
#   ./scripts/termux-start.sh --fondo      en segundo plano, con logs en logs/bot.log (lo usa Termux:Boot)
set -u
cd "$(dirname "$0")/.." || exit 1

mkdir -p logs
chmod 700 logs

if [ "${1:-}" = "--fondo" ]; then
  # Rotación simple: si el log pasa de 5 MB, se guarda una sola copia anterior.
  if [ -f logs/bot.log ] && [ "$(wc -c < logs/bot.log)" -gt 5242880 ]; then
    mv -f logs/bot.log logs/bot.log.1
  fi
  exec >> logs/bot.log 2>&1
fi

# Pide a Android que no duerma el procesador mientras el bot corre (deja una notificación fija de Termux).
command -v termux-wake-lock >/dev/null && termux-wake-lock

while true; do
  echo "$(date -u +%FT%TZ) ---- iniciando bot"
  node src/index.js
  echo "$(date -u +%FT%TZ) ---- el bot terminó (código $?); reinicio en 15 s"
  sleep 15
done
