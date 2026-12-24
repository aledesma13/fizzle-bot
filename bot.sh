#!/usr/bin/env bash
# Atajos para operar FizzleBot (sticker-sound) en el servidor con Docker.
#
#   ./bot.sh status                  ¿corre? ¿conectado a WhatsApp? últimos stickers
#   ./bot.sh logs                    logs en vivo (Ctrl+C para salir; el bot sigue)
#   ./bot.sh start | stop | restart
#   ./bot.sh update                  git pull + reconstruir sin caché (parches de Debian) + arrancar + limpiar
#   ./bot.sh backup                  copia de data/ y .env en ~/backups/sticker-sound (guarda las 7 últimas)
#   ./bot.sh numeros                 lista los números autorizados
#   ./bot.sh agregar 8091234567 ...  autoriza números (809/829/849 sin el 1 también vale)
#   ./bot.sh quitar 18091234567 ...  les quita el permiso
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

ENV_FILE=.env
BACKUP_DIR="$HOME/backups/sticker-sound"
KEEP_BACKUPS=7
CONTAINER=sticker-sound

dc() { docker compose "$@"; }
corriendo() { [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" = "true" ]; }

status() {
  if corriendo; then
    local salud
    salud=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$CONTAINER")
    case "$salud" in
      healthy) echo "✅ Bot corriendo y conectado a WhatsApp." ;;
      starting) echo "⏳ Bot arrancando (todavía conectándose)." ;;
      *) echo "⚠️  Bot corriendo pero SIN conexión a WhatsApp (salud: ${salud:-desconocida}). Revisa: ./bot.sh logs" ;;
    esac
  else
    echo "❌ Bot detenido. Arráncalo con: ./bot.sh start"
  fi
  docker stats --no-stream --format '   CPU {{.CPUPerc}}  RAM {{.MemUsage}}' "$CONTAINER" 2>/dev/null || true
  dc logs --no-log-prefix --tail 500 2>/dev/null | grep -E "Conectado|Sticker enviado|rechazado|ERROR|Escanea" | tail -4 || true
}

backup() {
  [ -d data ] || { echo "No hay carpeta data/ que respaldar."; return 1; }
  umask 077
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  local archivo estaba=0
  archivo="$BACKUP_DIR/sticker-sound-$(date +%Y%m%d-%H%M%S).tar.gz"
  # Se detiene unos segundos para copiar una sesión consistente (WhatsApp la actualiza mientras corre).
  if corriendo; then estaba=1; dc stop >/dev/null; fi
  local ok=0
  tar -czf "$archivo" data "$ENV_FILE" || ok=$?
  if [ "$estaba" = 1 ]; then dc start >/dev/null; fi   # vuelve a arrancar aunque la copia haya fallado
  if [ "$ok" != 0 ]; then rm -f -- "$archivo"; echo "❌ Falló la copia (tar salió con $ok). El bot sigue como estaba."; return 1; fi
  chmod 600 "$archivo"
  echo "✅ Backup: $archivo ($(du -h "$archivo" | cut -f1))"
  # Conserva solo los últimos $KEEP_BACKUPS.
  ls -1t "$BACKUP_DIR"/sticker-sound-*.tar.gz 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | while read -r viejo; do
    rm -f -- "$viejo" && echo "   Borré el backup viejo $(basename "$viejo")"
  done
}

update() {
  umask 022   # el contenedor corre con otro usuario: el código debe quedar legible
  git pull --ff-only
  # Relanza con el bot.sh recién bajado: si el pull lo cambió, esta copia en ejecución es la vieja.
  exec "$0" _reconstruir
}

reconstruir() {
  # --pull: base nueva si la hay. --no-cache: vuelve a instalar FFmpeg y demás paquetes de Debian,
  # así cada update trae también sus parches de seguridad (sin esto Docker reutiliza la capa vieja).
  dc build --pull --no-cache
  dc up -d
  docker image prune -f >/dev/null
  status
}

# ---- Números autorizados (ALLOWED_NUMBERS en .env) ----
lista() { grep -E '^ALLOWED_NUMBERS=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d ' \r' | tr ',' '\n' | grep -E '^[0-9]+$' || true; }

# Deja solo dígitos; a un número dominicano de 10 dígitos (809/829/849) le agrega el 1 del país.
normalizar() {
  local n
  n=$(printf '%s' "$1" | tr -cd '0-9')
  case "$n" in 809???????|829???????|849???????) n="1$n" ;; esac
  printf '%s' "$n"
}

# Escribe en un archivo nuevo y lo reemplaza de una vez: si algo falla, el .env viejo queda intacto.
guardar() {
  local csv tmp
  csv=$(paste -sd, -)
  tmp=$(mktemp .env.XXXXXX)
  awk -v v="$csv" '/^ALLOWED_NUMBERS=/ { if (!hecho) print "ALLOWED_NUMBERS=" v; hecho = 1; next } { print }
                   END { if (!hecho) print "ALLOWED_NUMBERS=" v }' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$ENV_FILE"
}

# El .env solo se lee al crear el contenedor: hay que recrearlo (un "restart" no basta).
aplicar() {
  if corriendo; then echo "Aplicando cambios..."; dc up -d --force-recreate >/dev/null; echo "✅ Listo."; fi
}

numeros() { echo "Números autorizados ($(lista | wc -l)):"; lista | sed 's/^/  /'; }

agregar() {
  [ $# -gt 0 ] || { echo "Uso: ./bot.sh agregar 8091234567 [otro ...]"; return 1; }
  local actuales nuevos="" n cambios=0
  actuales=$(lista)
  for arg in "$@"; do
    n=$(normalizar "$arg")
    if [ ${#n} -lt 8 ] || [ ${#n} -gt 15 ]; then echo "❌ $arg: no parece un número (usa código de país + número)."; continue; fi
    if printf '%s\n%s\n' "$actuales" "$nuevos" | grep -qx "$n"; then echo "• $n ya estaba autorizado."; continue; fi
    nuevos=$(printf '%s\n%s' "$nuevos" "$n"); cambios=$((cambios + 1)); echo "✅ $n agregado."
  done
  [ $cambios -gt 0 ] || return 0
  printf '%s\n%s\n' "$actuales" "$nuevos" | grep -E '^[0-9]+$' | guardar
  aplicar
}

quitar() {
  [ $# -gt 0 ] || { echo "Uso: ./bot.sh quitar 18091234567 [otro ...]"; return 1; }
  local restantes n cambios=0
  restantes=$(lista)
  for arg in "$@"; do
    n=$(normalizar "$arg")
    if printf '%s\n' "$restantes" | grep -qx "$n"; then
      restantes=$(printf '%s\n' "$restantes" | grep -vx "$n" || true); cambios=$((cambios + 1)); echo "✅ $n quitado."
    else
      echo "• $n no estaba en la lista."
    fi
  done
  [ $cambios -gt 0 ] || return 0
  if [ -z "$(printf '%s' "$restantes" | tr -d '[:space:]')" ]; then echo "❌ No puedo dejar la lista vacía: el bot no arrancaría."; return 1; fi
  printf '%s\n' "$restantes" | grep -E '^[0-9]+$' | guardar
  aplicar
}

comando="${1:-status}"
[ $# -gt 0 ] && shift
case "$comando" in
  status|estado) status ;;
  logs|log) dc logs -f --tail 100 ;;
  start|iniciar) dc up -d && status ;;
  stop|detener) dc stop ;;
  restart|reiniciar) dc restart && status ;;
  update|actualizar) update ;;
  _reconstruir) reconstruir ;;
  backup) backup ;;
  numeros|números) numeros ;;
  agregar) agregar "$@" ;;
  quitar) quitar "$@" ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
