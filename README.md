# FizzleBot

Bot personal de WhatsApp: le envías un video y te devuelve un **sticker animado con el sonido del video integrado**.

> Estado: en uso personal. 53 pruebas automáticas (con FFmpeg real) y stickers con sonido probados en un teléfono.
>
> Proyecto independiente, sin relación con WhatsApp ni Meta. Usa una conexión no oficial: lee [Riesgos](#riesgos-y-limitaciones-conocidas) antes de instalarlo.

## Cómo funciona

```
Tu teléfono ──video──▶ WhatsApp ──▶ bot (Baileys)
                                     │ 1. ¿Chat privado? ¿Número autorizado? ¿Pesa menos de 16 MB?
                                     │ 2. Descarga a una carpeta temporal con nombre aleatorio
                                     │ 3. FFmpeg: video → WebP animado 512×512 (< 500 KB)
                                     │ 4. FFmpeg: audio → Ogg/Opus de la misma duración
                                     │ 5. Sube ambos y envía UN sticker que lleva el audio dentro
                                     │ 6. Borra la carpeta temporal
Tu teléfono ◀──sticker con sonido────┘
```

| Archivo | Qué hace | Si no existiera… |
|---|---|---|
| `src/index.js` | Arranca todo y cierra ordenadamente. | — |
| `src/config.js` | Lee el `.env`. Si no hay número autorizado, no arranca. | El bot quedaría abierto a cualquiera. |
| `src/whatsapp.js` | Conexión con WhatsApp: QR, reconexión, error 405. | Se caería con el primer corte de internet. |
| `src/bot.js` | Filtra mensajes, autoriza, cola de un video a la vez, limpieza. | Cualquier mensaje haría trabajar al bot. |
| `src/media.js` | Conversión con FFmpeg y validación del video. | — |
| `src/ffmpeg.js` | Ejecuta FFmpeg con restricciones de seguridad. | Un archivo manipulado podría hacer que FFmpeg lea otros archivos o abra URLs. |
| `src/sound-sticker.js` | Arma el mensaje "sticker con audio dentro". | Llegaría un sticker mudo. |
| `src/exif.js` | Pone el nombre del paquete (FizzleBot) dentro del sticker. | Al tocarlo no se vería de dónde viene. |
| `src/inspect.js` | Diagnóstico (solo con `DEBUG=true`) de los stickers recibidos. | — |
| `src/log.js` | Logs sin números completos ni contenido. | — |
| `Dockerfile`, `compose.yaml` | Imagen y arranque endurecidos para el servidor. | Habría que instalar Node y FFmpeg a mano en el servidor. |

**Baileys** es una librería que se conecta a WhatsApp como un "dispositivo vinculado" (igual que WhatsApp Web).
**FFmpeg** es el programa que convierte video y audio.
WhatsApp no ofrece una forma oficial de enviar stickers con sonido: `src/sound-sticker.js` arma ese mensaje a mano (ver `DECISIONS.md`, D-002).

## Requisitos

- **Node.js 22**.
- **FFmpeg** con `libwebp` y `libopus`. En Windows:
  ```powershell
  winget install Gyan.FFmpeg
  ```
  Cierra y abre la terminal después de instalarlo.
- Un **número de WhatsApp para el bot**, distinto del tuyo (ver "Riesgos").

## Instalación

```powershell
git clone https://github.com/aledesma13/fizzle-bot.git
```

```powershell
cd fizzle-bot
```

```powershell
npm ci --ignore-scripts
```

```powershell
Copy-Item .env.example .env
```

Edita `.env` y pon tu número en `ALLOWED_NUMBERS` (código de país + número, solo dígitos; varios separados por coma).
El bot lee el `.env` solo al arrancar: después de cambiarlo, reinícialo (Ctrl+C y `npm start`).

## Vincular WhatsApp (solo la primera vez)

1. `npm start`
2. Aparece un código QR en la terminal.
3. En el teléfono **del número del bot**: WhatsApp › Dispositivos vinculados › Vincular un dispositivo › escanea el QR.
4. La sesión se guarda en `session/`. Las próximas veces conecta solo.

Para desvincular: en el teléfono, cierra la sesión del dispositivo vinculado y borra la carpeta `session/`.

## Uso

Desde **tu** número, envía un video (máx. 10 s, 16 MB, con sonido) al número del bot en un chat privado.
El bot reacciona con ⏳ mientras trabaja. Si el video se pasa de 10 s por menos de 1 s, lo recorta; si se pasa más, te avisa.

**Encuadre** (`STICKER_FIT=auto`, por defecto): el sticker se recorta al centro para llenar el cuadrado, salvo que el video sea muy alargado (lado largo más del doble del corto), en cuyo caso se muestra completo con bordes transparentes. Para decidirlo tú en un video concreto, escribe en el pie del video:

| Pie del video | Resultado |
|---|---|
| `completo`, `entero` o `full` | Video entero, con bordes transparentes |
| `llenar`, `recortar`, `cuadrado` o `fill` | Recorte al centro, llena el cuadrado |

`STICKER_FIT=fill` o `full` en el `.env` fija un modo por defecto distinto de `auto`. El pie del video sigue mandando.

## Servidor 24/7 propio (Docker)

`./bot.sh` maneja el bot: estado, logs, actualización, backups y números autorizados.

## Servidor 24/7 en un Android viejo (Termux, gratis) — despliegue anterior

Guía paso a paso en [docs/DESPLIEGUE-ANDROID.md](docs/DESPLIEGUE-ANDROID.md). El celular queda enchufado en casa; `scripts/termux-start.sh` mantiene el bot vivo y Termux:Boot lo arranca al encender.

## Servidor 24/7 (Docker en Oracle Cloud, gratis)

Guía paso a paso en [docs/DESPLIEGUE-ORACLE.md](docs/DESPLIEGUE-ORACLE.md). En resumen:

```bash
cp .env.example .env && chmod 600 .env   # pon tus números
docker compose up -d --build              # construye y arranca
docker compose logs -f                    # muestra el QR la primera vez
```

La imagen (`Dockerfile`) trae Node 22 y FFmpeg, corre sin root, con el sistema de archivos de solo lectura, sin privilegios del kernel y con los temporales en memoria. La sesión vive en un volumen de Docker. `docker build --target test .` corre todas las pruebas dentro de la imagen.

## Pruebas

```powershell
npm test
```

- **Unitarias** (`test/unit.test.js`, `test/bot.test.js`): reglas, autorización, cola, límites, limpieza, reconexión. Sin red.
- **Formato** (`test/sound-sticker.test.js`): arma el mensaje con el protobuf y el cifrado reales de Baileys usando un WhatsApp falso.
- **Integración** (`test/media.integration.test.js`): FFmpeg real con videos generados. Se omiten si FFmpeg no está instalado.
- **Real con WhatsApp**: manual.

## Seguridad

- Solo responde a los números de `ALLOWED_NUMBERS`, solo en chats privados. A los demás no les contesta nada.
- Límite de tamaño declarado **y** real durante la descarga; límite de duración; un video a la vez.
- FFmpeg: sin consola (no hay inyección de comandos), solo formato MP4, solo archivos locales, tiempo máximo y 2 hilos.
- Archivos temporales con nombre aleatorio, borrados siempre al terminar; los restos de un corte se borran al arrancar.
- No se guarda ningún video, audio ni sticker. Lo único en disco es la sesión de WhatsApp.
- **`session/` equivale a tu cuenta iniciada.** No la compartas, no la subas a GitHub (ya está en `.gitignore`).

## Consumo medido (PC de desarrollo, 16 núcleos, FFmpeg limitado a 2 hilos)

| Video (vertical 720×1280, con audio) | Tiempo de conversión | Sticker | Audio |
|---|---:|---:|---:|
| 3 s, movimiento normal | 1,7 s (15 fps) | 264 KB | 22 KB |
| 10 s, movimiento normal | 9,1 s (12 fps) | 489 KB | 79 KB |
| 10 s, peor caso (ruido puro) | 15,4 s (8 fps) | 200 KB | 79 KB |
| Prueba real: 3 s desde un teléfono | 3,3 s incluido el envío | 172 KB | — |

- Memoria de FFmpeg en el peor caso: ~63 MB por proceso (medido con `-benchmark`).
- No medido todavía: memoria del proceso Node con WhatsApp conectado, tiempos de subida/envío, y tiempos en un VPS pequeño (se esperan más lentos).
- Los videos de prueba son sintéticos; los videos reales de un teléfono pueden variar.

## Riesgos y limitaciones conocidas

- Baileys no es oficial: WhatsApp puede **bloquear el número del bot**. Usa un número secundario.
- El formato del sticker con sonido es ingeniería inversa: una actualización de WhatsApp puede romperlo.
- El sonido se comprobó en un teléfono real; falta verificarlo por separado en Android, iPhone y WhatsApp Web/Desktop.
- Videos que no sean MP4/MOV se rechazan (WhatsApp envía los videos como MP4).

## Créditos y licencia

Licencia [MIT](LICENSE). Reutiliza código de tres proyectos MIT: whatsapp-sound-sticker-bot, whatsapp-figurinhas-com-som y wa-sound-sticker. El detalle y sus avisos están en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
