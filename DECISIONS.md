# Registro de decisiones

Estados: `PROPUESTA` (pendiente de tu decisión) · `ACORDADA` · `IMPLEMENTADA` · `DESCARTADA`.

---

## D-001 — Proyecto base
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA
- **Decisión:** proyecto propio y pequeño que reutiliza, con su aviso MIT, piezas de DavidRamirez206 (FFmpeg, video→WebP, lector WebP) y de coelhobugado (formato del mensaje con sonido, sidecar, versión de WhatsApp Web).
- **Alternativas consideradas:** bifurcar DavidRamirez206 y endurecerlo; bifurcar coelhobugado y recortarlo.
- **Justificación:** de David, lo bien hecho y probado; de coelho, solo el formato más completo. Sin auto-actualización, descargadores, grupos ni persistencia.
- **Consecuencias:** ~780 líneas de código propio (frente a 3.000–5.300). Los cambios de WhatsApp los aplicamos nosotros, revisados. Avisos de licencia en `THIRD_PARTY_NOTICES.md`.

## D-002 — Formato del mensaje con sonido
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA — validado en teléfono real el 2026-12-03 (suena)
- **Decisión:** `wrapped` (envoltorio 134 + `streamingSidecar`) por defecto; `simple` (campo 26 directo) disponible con `STICKER_FORMAT=simple`.
- **Justificación:** es el formato más completo y el único con pruebas declaradas en 2 plataformas.
- **Consecuencias:** las pruebas automáticas confirman que el mensaje se arma como se espera y que el sidecar coincide con el cifrado de Baileys. Que **suene** en un teléfono solo se sabrá en la prueba real (Etapa 4). Nota: ambos formatos usan el mismo audio con sidecar; el `simple` no es idéntico al de David (él no usa sidecar y marca `ptt: true`).

## D-003 — Versión de Baileys
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA
- **Decisión:** `@whiskeysockets/baileys` **7.0.0** exacta (sin `^`), y consulta de la versión actual de WhatsApp Web al conectar (evita el error 405).
- **Consecuencias:** verificado con pruebas que el parche del codificador funciona en 7.0.0, incluida la copia a los otros dispositivos (`deviceSentMessage`). Actualizar Baileys será una decisión explícita, nunca automática.

## D-004 — Docker
- **Fecha:** 2026-12-03
- **Estado:** ACORDADA
- **Decisión:** instalación directa en la PC para pruebas; Dockerfile endurecido solo para el VPS (Etapa 5).
- **Actualización:** implementado en D-012.

## D-005 — FFmpeg y Node 22 en tu PC
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA (FFmpeg 9.1 de gyan.dev instalado por el usuario con winget)
- **Node 22:** ya estaba instalado en Volta (22.22.2). `package.json` lo fija, así que en la carpeta del proyecto se usa solo. No hizo falta instalar nada.
- **FFmpeg:** 9.1 full build (gyan.dev), con libwebp y libopus. Verificado.
- **Consecuencias:** las 36 pruebas corren completas (sin omitidas).

## D-006 — Decisiones menores tomadas de forma autónoma
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA (fáciles de cambiar si no te gustan)
- **Sin pino:** Baileys recibe un logger mudo propio (10 líneas). Una dependencia menos y Baileys no escribe datos de mensajes en los logs.
- **Video sin audio:** se rechaza con un mensaje claro (no se envía un sticker mudo).
- **Video demasiado largo:** se rechaza con un mensaje (no se recorta). Así el límite de duración también protege la CPU.
- **Solo MP4/MOV:** FFmpeg se fuerza a leer MP4 (`-f mov`) y solo archivos locales (`-protocol_whitelist file`).
- **Números no autorizados:** no reciben ninguna respuesta, para que el bot no revele que existe.
- **Cola:** un video a la vez y hasta 3 esperando (`MAX_QUEUE`); si se llena, se avisa.
- **Sin comando:** cualquier video del número autorizado se convierte (no hace falta escribir `!a`).

## D-007 — Escalones de baja resolución para videos difíciles
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA
- **Problema:** con el peor caso medido (ruido puro, 10 s) ningún escalón de calidad bajaba de 500 KB y el bot respondía con un error.
- **Decisión:** 4 escalones finales con resolución de trabajo 384/320/256, ampliados de vuelta a 512 (el sticker se ve del mismo tamaño, más suave).
- **Alternativas consideradas:** recortar el video automáticamente (cambia lo que pidió el usuario); planificador por muestreo como el de David (~200 líneas más).
- **Consecuencias:** en el peor caso tarda más (~20 s en esta PC), pero siempre entrega el sticker. Los videos normales nunca llegan a esos escalones.

## D-008 — Videos HD llegaban duplicados
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA
- **Problema (comprobado en la prueba real):** un video enviado una vez generó dos stickers. El log de diagnóstico mostró que WhatsApp manda el video normal (480x848) y, ~1,5 s después, la copia HD (720x1280) como `associatedChildMessage`.
- **Decisión:** ignorar el mensaje asociado y procesar solo el primero.
- **Alternativa considerada:** esperar la copia HD y procesar esa (más calidad, pero más espera y más lógica). El sticker se reduce a 512 px, así que la diferencia es pequeña.
- **Consecuencias:** un video = un sticker. Prueba unitaria añadida.

## Registro de la prueba real (Etapa 4)
- **2026-12-03:** cuenta del bot vinculada por QR. Reconexión sin QR tras reiniciar: OK.
- **Sticker con sonido (formato `wrapped`):** llega como sticker y **suena** (confirmado por el usuario). Dispositivo/s: pendiente de anotar.
- **Varios números autorizados:** funciona (5 números en `.env`).
- **Pendiente:** video sin audio, video > 10 s, archivo pesado, número no autorizado, iPhone/WhatsApp Web, corte de internet.

## D-009 — Recorte, fluidez y mejoras de calidad
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA (pedida por el usuario: "recórtalos a 10 s y aplica mejoras para los fps")
- **Recorte:** videos de hasta `MAX_SECONDS + 1 s` se recortan a `MAX_SECONDS`; más largos se rechazan. Motivo: WhatsApp redondea la duración (un video "de 10 s" medía 10,5 s en la prueba real).
- **Fluidez primero:** la escalera baja primero la calidad y después los fps (15 → 12 → 10 → 8 → 6). En un sticker pequeño se nota más el movimiento entrecortado que la compresión.
- **Nunca más fps que el original:** un video de 10 fps no se convierte a 15 fps (repetir cuadros solo agrega peso).
- **Menos codificaciones:** si un intento pesa mucho más del límite, se saltan escalones; los clips de más de 7 s empiezan en el tercer escalón.
- **Audio sin "clic":** fundido de 20 ms al inicio y 80 ms al final, para que no suene un golpe cada vez que el sticker se repite.
- **Reacción ⏳:** el bot reacciona al video mientras lo procesa y quita la reacción al terminar.
- **DEBUG desactivado** de nuevo tras resolver D-008 (se puede activar en `.env`).
- **Medición (mismos videos sintéticos que antes):** 10 s normal: 12 fps en 9,1 s (antes 10 fps en 6,8 s); 6 s normal: 15 fps calidad 50 (antes 45); peor caso 10 s: 15,4 s (antes 20,4 s). Más fluido a cambio de unos segundos en clips largos.

## D-010 — Que el sticker parezca uno normal ("FizzleBot")
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA (paso 1). Paso 2 pendiente: comparar con un sticker oficial con sonido.
- **Decisión (opción C acordada):**
  1. El sticker llega suelto, sin citar el video (`REPLY_TO_MESSAGE=false`). Los mensajes de error sí citan, para saber a qué video se refieren.
  2. Recorte al centro para llenar el cuadrado (`STICKER_FIT=fill`; `full` vuelve al video completo con bordes transparentes).
  3. Datos del paquete en el EXIF del WebP: nombre **FizzleBot** (`STICKER_PACK_NAME`), autor opcional (`STICKER_PUBLISHER`), emoji 🔊. Se reservan 4 KB bajo el límite de 500 KB.
  4. Diagnóstico con `DEBUG=true`: estructura de los stickers recibidos (campos protobuf, bloques del WebP, datos del paquete), sin enlaces ni claves.
- **Código reutilizado:** EXIF adaptado de wa-sound-sticker (MIT, @alkhrzmy); aviso en `THIRD_PARTY_NOTICES.md`.
- **Observación de la prueba real (antes de este cambio):** videos reales de 10 s tardaron ~24 s y salieron a 8–10 fps con 5 codificaciones. Los videos de teléfono comprimen peor que los sintéticos; posible mejora futura.

## D-011 — Encuadre automático según el video
- **Fecha:** 2026-12-03
- **Estado:** IMPLEMENTADA. Pruebas unitarias e integración OK; prueba real pendiente.
- **Problema:** el recorte al centro (`fill`) queda bien en videos verticales u horizontales normales, pero en videos muy alargados (panorámicas, capturas de pantalla estrechas) corta lo importante.
- **Decisión:** `STICKER_FIT=auto` (nuevo valor por defecto).
  - Si el lado largo mide más del doble que el corto (relación > 2:1), usa `full` (video completo con bordes transparentes).
  - Si no, usa `fill` (recorte al centro).
  - El pie del video manda sobre la regla: si contiene «completo», «entero» o «full» fuerza `full`; si contiene «llenar», «recortar», «cuadrado» o «fill» fuerza `fill`. Mayúsculas y tildes no importan.
- **Consecuencias:** no hay que tocar el `.env` para cada video. Un 9:16 de teléfono (1,78) sigue recortándose; para verlo entero hay que escribir «completo» en el pie. El log indica qué encuadre se usó.

## D-012 — Servidor 24/7: Oracle Cloud Always Free + Docker
- **Fecha:** 2026-12-03
- **Estado:** ACORDADA. Imagen probada en Docker (x86 y ARM emulado); despliegue real pendiente (lo hace el usuario con la guía).
- **Alternativas evaluadas:** Oracle Always Free (ARM), Google Cloud e2-micro (1 GB, CPU compartida y débil para FFmpeg), teléfono o Raspberry Pi en casa. Los servicios gratuitos que se "duermen" (Render, etc.) no sirven para un bot siempre conectado.
- **Decisión:** Oracle Ampere A1 con **2 OCPU / 12 GB**, dentro del límite oficial (4/24) y del reportado en 2026 (2/12, no confirmado por Oracle). Ubuntu 24.04 + Docker de los repositorios de Ubuntu.
- **Imagen:** `node:22-bookworm-slim` + FFmpeg 5.1 de Debian. Etapa `test` que corre las 51 pruebas; etapa `runtime` con usuario `node`, `tini`, sesión en `/data`.
- **Endurecimiento (compose.yaml):** `read_only`, `/tmp` en tmpfs de 256 MB, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, 1 GB de RAM, logs rotados. Sin puertos publicados.
- **Código en GitHub:** repositorio **privado** del usuario (autorizado el 2026-12-03). El servidor lo clona con una deploy key de solo lectura. `.env` y `session/` nunca se suben.
- **Riesgos:** Oracle puede reclamar máquinas inactivas (CPU p95 < 20 % en 7 días); se mitiga con la guía para recrearla. En la nueva máquina se escanea un QR nuevo: la sesión no se copia.

## D-013 — Servidor en un Android viejo con Termux
- **Fecha:** 2026-12-05
- **Estado:** ACORDADA. Guía y script listos; prueba en el celular pendiente.
- **Motivo:** el registro de Oracle falla repetidamente con "Se ha superado el número máximo de solicitudes". El usuario tiene un Android viejo.
- **Decisión:** Termux (F-Droid) + `nodejs-lts` + `ffmpeg`. Arranque con `scripts/termux-start.sh` (reinicia si el bot se cae, `termux-wake-lock`, log con rotación simple) y Termux:Boot para encender solo. Código por deploy key de solo lectura.
- **Verificado:** instalación con `npm ci --omit=dev --omit=peer --ignore-scripts` no instala `sharp` (no compila en Android y el bot no la usa); las 51 pruebas pasan sin ella (Linux/Docker).
- **No verificado:** que el FFmpeg de Termux traiga libwebp y libopus (el bot lo comprueba al arrancar), la velocidad del celular y que Android no mate el proceso en cada marca.
- **Oracle (D-012):** queda como opción futura; los archivos Docker siguen sirviendo para cualquier servidor Linux.

## D-014 — Nitidez antes que fps
- **Fecha:** 2026-12-05
- **Estado:** ACORDADA (opción A).
- **Problema:** con el límite de 500 KB de WhatsApp, un video largo con movimiento no puede tener a la vez 15 fps y 512 px nítidos.
- **Decisión:** se mantiene la escalera actual: baja fps (hasta 10) antes de bajar la resolución. Se descartó un modo «fluido» (15 fps a 384 px).
- **Medido el mismo día:** el resultado no depende del aparato ni de los hilos (sticker idéntico con 1, 2, 4 u 8 hilos); solo cambia el tiempo. `FFMPEG_THREADS=4` convierte ~1,5x más rápido que 2 (20 s contra 29 s en el peor caso, Docker con 4 CPU).
- **Medido en el celular (Huawei P20 lite, Node 26, FFmpeg 9.1 de Termux, 2026-12-05):** las 51 pruebas pasan. Peor caso (10 s con mucho movimiento): ~54–63 s; video corto normal: ~6–12 s. Cambiar los hilos (2, 4, 8) no cambia el tiempo en el celular, así que allí se usa 2.

## D-015 — Velocidad en el celular: núcleos según el grupo de Android
- **Fecha:** 2026-12-05
- **Estado:** IMPLEMENTADA (sin cambios en la conversión).
- **Hallazgo:** Android pone en el grupo `background` (núcleos 0-3, los lentos de 1,7 GHz, y a veces solo 2-3) a los procesos que nacen por SSH o Termux:Boot. Los que nacen desde una terminal de Termux visible quedan en `top-app` (núcleos 0-7, incluidos los rápidos de 2,36 GHz). Sin root no se puede mover un proceso después.
- **Medido (mismo video de 4,2 s, 4 codificaciones, mismo resultado):** 34,8 s en `background`, 20,4 s en `top-app`.
- **Descartado:** codificar intentos en paralelo (implementado y medido en el celular: más lento, 90 s contra 71 s en el peor caso, porque los intentos se pelean por los mismos núcleos lentos). Se eliminó el código a pedido del usuario.
- **Decisión:** arrancar el bot con `bot iniciar` desde Termux en pantalla. Termux:Boot sigue como respaldo tras un reinicio (modo lento hasta que se reinicie desde la pantalla). Atajo `scripts/bot` (estado, iniciar, detener, log).
- **Pendiente:** verificar que `top-app` se mantiene con la pantalla apagada.

## D-016 — Migración a un servidor propio con Docker
- **Fecha:** 2026-12-15
- **Estado:** IMPLEMENTADA. Corte hecho el 2026-12-15; celular detenido con su sesión intacta como respaldo.
- **Motivo:** el usuario quiere apagar el celular y correr el bot en un servidor propio, más rápido y sin depender de la pantalla encendida.
- **Decisiones (recomendadas y aprobadas):**
  - **Sesión copiada** del celular al servidor por SSH (sin pasar por el disco de la PC), en vez de un QR nuevo: no hay que re-vincular y la vuelta atrás es inmediata. Nunca dos instancias a la vez.
  - **Deploy key de solo lectura** en GitHub para que `./bot.sh update` haga `git pull` desde el servidor. La llave vive en `.deploy/`, fuera de git (no se toca `~/.ssh` del servidor).
  - En el celular se desactivan (sin borrar) Termux:Boot y las líneas `bot asegurar` del `.bashrc`, que lo arrancarían solo.
- **Docker:** base fijada `node:22.24.0-bookworm-slim`; estado en `./data` (bind mount, uid 1000 = usuario `node` del contenedor); sin `ports:`; `read_only`, tmpfs, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, 1 GB, 3 CPU; healthcheck por archivo (`HEALTH_FILE`, existe solo mientras hay conexión con WhatsApp).
- **Operación:** `bot.sh` (status, logs, start/stop/restart, update, backup con 7 copias, numeros/agregar/quitar).
- **Riesgo conocido:** volver al celular con su copia vieja de la sesión puede fallar si WhatsApp ya avanzó el estado de cifrado; en ese caso, QR nuevo.
- **Imagen base a Debian 13 (2026-12-15):** `node:22.24.0-trixie-slim` (FFmpeg 7.1.6, libwebp 1.5.0) en vez de bookworm (FFmpeg 5.1.9, libwebp 1.2.4). Medido en el servidor con 3 videos de prueba: mismo escalón, mismo peso y mismo tiempo; la calidad la limita el tope de 500 KB, no la versión. Se cambia por soporte de seguridad (Debian estable actual). Dos stickers de baja calidad en el servidor (6 fps res256 y 8 fps res384) coinciden con los del celular (FFmpeg 9.1) para videos de igual duración: son videos difíciles.
- **Medido en el servidor:** peor caso sintético 18 s con `FFMPEG_THREADS=4` (celular: 62–69 s). Videos reales: 8,8 s → 19,5 s; 10 s → 18,6 s.

## D-017 — Baileys 7.0.0 → 7.2.4 por seguridad
- **Fecha:** 2026-12-24
- **Estado:** PROBADA fuera del servidor. Falta desplegar y enviar un video real.
- **Motivo:** 7.0.2 (2026-12-04) y 7.2.2 corrigen avisos de seguridad de Baileys, entre ellos caídas del proceso provocadas a distancia y reenvío de mensajes recibidos como propios. `npm audit` y Dependabot no los mostraban: hay que mirar también las notas de versión de Baileys.
- **Verificado:** las 53 pruebas pasan. Los bytes del sticker con sonido son idénticos en 7.0.0 y 7.2.4 (formatos `wrapped` y `simple`, y la copia a los otros dispositivos). Baileys ya entiende el formato `wrapped` como `audioStickerMessage`. La sesión usa los mismos nombres de archivo; ahora guarda además una copia `.bak` de cada uno.
- **Cambio en el código:** el diagnóstico (solo `DEBUG=true`) veía dos veces un mismo sticker, porque el decodificador nuevo entra en el mensaje de adentro. Se avisa una sola vez.
- **Se mantiene el codificador propio** en vez del envío nativo: así este cambio es solo de seguridad. Pasar al nativo queda como mejora aparte.
- **Vuelta atrás:** volver al commit anterior y reconstruir; la copia de la sesión es el último recurso.

## D-018 — Baileys 7.2.4 → 7.3.1 por seguridad
- **Fecha:** 2026-12-28
- **Estado:** PROBADA fuera del servidor. Falta desplegar y enviar un video real.
- **Motivo:** 7.3.1 (2026-12-25) corrige 6 avisos de Baileys (4 medios, 2 bajos) que afectan a 7.3.0 y anteriores. Dependabot proponía 7.3.0, todavía afectada.
- **Verificado:** las 53 pruebas pasan. Los bytes del sticker con sonido son idénticos en 7.2.4 y 7.3.1 (`wrapped` y `simple`). Baileys calcula ahora el `streamingSidecar` del audio y su último bloque difiere del que arma el bot; el bot sigue enviando el suyo, así que el mensaje no cambia. Pendiente de estudiar cuál es el correcto. Según sus notas no hace falta volver a escanear el QR.
- **Vuelta atrás:** volver al commit anterior y reconstruir.
