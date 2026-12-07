# Correr FizzleBot en un Android viejo (Termux)

El celular queda en casa, enchufado y con Wi-Fi, como un mini servidor. Es gratis y no necesita cuentas ni tarjetas.

> **Estado:** esta guía no se ha probado en un celular real todavía. Cada paso dice qué deberías ver; si algo no coincide, para ahí y revisa el error.
> **Nunca** compartas en un chat la carpeta `session/`, el `.env` con datos reales, claves SSH privadas ni códigos de verificación.

## Qué necesitas

- Un Android **7 o más nuevo** (Ajustes → Acerca del teléfono → Versión de Android).
- Unos **2 GB libres** de almacenamiento.
- Cargador y Wi-Fi de casa.
- Este celular **no** es el principal del WhatsApp del bot: el bot se vincula como dispositivo, igual que en tu PC. El celular con WhatsApp Business se sigue abriendo de vez en cuando (ver la nota de 14 días en el README).

## 1. Instalar Termux (desde F-Droid, no desde Play Store)

La versión de Termux de Play Store está abandonada y falla al instalar paquetes.

1. En el celular viejo, abre <https://f-droid.org/packages/com.termux/> y descarga el APK que dice *Suggested*.
   - Android pedirá permiso para "instalar apps de origen desconocido" para el navegador: acéptalo solo para esto.
2. Instala también **Termux:Boot** (para que el bot arranque solo al encender): <https://f-droid.org/packages/com.termux.boot/>.
3. Abre **Termux:Boot** una vez (solo abrirla y cerrarla; así Android la registra).

## 2. Que Android no mate a Termux

Android cierra apps en segundo plano para ahorrar batería. Hay que excluir a Termux:

1. Ajustes → Aplicaciones → **Termux** → Batería → **Sin restricciones** (o "No optimizar"). Los nombres cambian según la marca.
2. Haz lo mismo con **Termux:Boot**.
3. **Android 14 o más nuevo:** Ajustes → Opciones de desarrollador → activa **"Desactivar restricciones de procesos secundarios"** si aparece. (Para ver las opciones de desarrollador: Acerca del teléfono → toca 7 veces "Número de compilación".)
4. Si es Xiaomi, Huawei u Oppo, suelen tener además un "inicio automático" o "ahorro de batería" propio: activa el inicio automático de Termux y Termux:Boot.

### Huawei con EMUI 9 (por ejemplo P20 lite, Android 9)

Huawei es de las marcas que más cierra apps en segundo plano. Los nombres de los menús pueden variar un poco; no los verifiqué en tu modelo exacto.

1. **Ajustes → Batería → Inicio de aplicaciones** → Termux: desactiva "Gestionar automáticamente" y deja activadas las tres opciones (**Inicio automático**, **Inicio secundario**, **Ejecutar en segundo plano**). Repite con **Termux:Boot**.
2. **Ajustes → Aplicaciones → Aplicaciones → ⋮ → Acceso especial → Optimización de batería** → "Todas las aplicaciones" → Termux → **No permitir**. Igual con Termux:Boot.
3. **Ajustes → Batería**: apaga el **Modo de ahorro de energía** y el **Ultra**.
4. **Ajustes → Conexiones inalámbricas → Wi-Fi → ⋮ → Configuración avanzada**: si aparece "Mantener Wi-Fi activo durante la suspensión", ponlo en **Siempre**.
5. En la vista de apps recientes, desliza **hacia abajo** la tarjeta de Termux para **bloquearla** (aparece un candado).
6. Android 9 no tiene el "asesino de procesos secundarios" de Android 12+, así que el punto 3 de arriba no aplica.

### El aparato

- **Sin funda**, en un lugar ventilado y sin sol: convertir video calienta el procesador, y si se calienta, se pone más lento.
- Si tiene muchas apps o cuentas viejas, conviene un **restablecimiento de fábrica** antes de empezar (libera memoria y quita apps que corren en segundo plano). Borra todo lo del celular: hazlo solo si no hay nada que quieras guardar.
- Desinstala o desactiva lo que no uses y quita las actualizaciones automáticas de la tienda de apps.

## 3. Instalar lo necesario (dentro de Termux)

```bash
pkg update && pkg upgrade -y
pkg install -y nodejs-lts ffmpeg git openssh nano
node --version        # debe decir v22.12 o más
ffmpeg -hide_banner -encoders | grep -E "libwebp|libopus"   # deben salir las dos líneas
```

Si `pkg update` pregunta algo sobre archivos de configuración, presiona `Enter` (deja la opción por defecto).

## 4. (Opcional, recomendado) Manejarlo desde tu PC

Escribir comandos largos en el celular es incómodo. Puedes entrar a Termux desde la PC por SSH:

En Termux:

```bash
passwd          # crea una contraseña para Termux (escríbela tú)
whoami          # anota el usuario (algo como u0_a123)
ifconfig wlan0 | grep "inet "   # anota la IP, por ejemplo 192.168.1.50
sshd            # arranca el servidor SSH en el puerto 8022
```

En PowerShell de tu PC:

```powershell
ssh -p 8022 USUARIO@IP_DEL_CELULAR
```

Solo funciona dentro de tu Wi-Fi de casa: el puerto no queda abierto a internet.

## 5. Bajar el código (deploy key de solo lectura)

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_fizzlebot -N "" -C fizzlebot-android
cat ~/.ssh/github_fizzlebot.pub
```

En GitHub: repositorio **fizzlebot** → Settings → **Deploy keys** → **Add deploy key**. Título `android`, pega la línea, **sin** marcar "Allow write access".

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_fizzlebot
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config
git clone https://github.com/aledesma13/fizzle-bot.git fizzlebot
cd fizzlebot
npm ci --omit=dev --omit=peer --ignore-scripts
chmod +x scripts/termux-start.sh
```

`--omit=peer --ignore-scripts` evita instalar `sharp` (una librería de imágenes opcional que el bot no usa y que no compila en Android).

## 6. Configurar

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Pon `ALLOWED_NUMBERS` igual que en tu PC y ajusta estos valores para el celular:

```ini
DEBUG=false
FFMPEG_THREADS=2            # medido en un P20 lite: 2, 4 u 8 hilos tardan lo mismo (~62 s en el peor caso)
FFMPEG_TIMEOUT_SECONDS=180  # el celular es más lento que la PC: margen para que no corte un video largo
```
En nano: `Ctrl+O`, `Enter`, `Ctrl+X` (en el teclado de Termux, `Ctrl` está en la fila de teclas extra).

## 7. Apagar el bot de la PC

Dos copias conectadas a la vez se pisan. **Cierra el bot de tu PC antes de seguir.**

## 8. Primer arranque y QR

```bash
./scripts/termux-start.sh
```

Debe decir `FFmpeg: ffmpeg version …` y luego mostrar un QR. En el celular **con WhatsApp Business del bot**: Dispositivos vinculados → Vincular un dispositivo → escanea.

- Si el QR se ve cortado en la pantalla del celular viejo, hazlo desde la PC por SSH (paso 4): se ve completo.
- Cuando diga `Conectado a WhatsApp.`, manda un video de prueba y anota cuánto tardó (sale en el log).

Sal con `Ctrl+C`. En el teléfono del bot desvincula el dispositivo viejo (la PC).

## 9. Que arranque solo

```bash
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/fizzlebot <<'EOF'
#!/data/data/com.termux/files/usr/bin/bash
cd ~/fizzlebot && ./scripts/termux-start.sh --fondo
EOF
chmod +x ~/.termux/boot/fizzlebot
```

**Prueba:** reinicia el celular, no abras nada, y manda un video al bot. Debe responder solo. Termux deja una notificación fija ("wake lock"): es normal y es lo que lo mantiene despierto.

## 10. Uso diario: el comando `bot`

Instálalo una vez: `ln -sf ~/fizzlebot/scripts/bot $PREFIX/bin/bot`.

| Escribes en Termux | Qué hace |
|---|---|
| `bot` | ¿Está corriendo? ¿En modo rápido o lento? Últimos stickers |
| `bot iniciar` | Lo arranca (o reinicia) en segundo plano |
| `bot detener` | Lo detiene |
| `bot log` | Log en vivo (Ctrl+C para salir; el bot sigue) |
| `bot numeros` | Lista los números autorizados |
| `bot agregar 8091234567` | Autoriza uno o varios números (809/829/849 sin el 1 también vale) |
| `bot quitar 18091234567` | Les quita el permiso |

Prueba rápida sin Termux: mándale "hola" al bot por WhatsApp; si responde con instrucciones, está vivo.

### Modo rápido: arráncalo desde la pantalla

Android reparte los núcleos según de dónde nace cada proceso, y sin root no se puede cambiar después:

| Cómo se arrancó | Núcleos | Mismo video de 4,2 s (4 intentos) |
|---|---|---|
| Por SSH o Termux:Boot (`background`) | 0-3 o menos, solo los lentos (1,7 GHz) | 34,8 s |
| Escribiendo `bot iniciar` con Termux **en pantalla** (`top-app`) | 0-7, incluidos los rápidos (2,36 GHz) | **20,4 s** |

Medido en un Huawei P20 lite. El sticker sale idéntico; solo cambia el tiempo. Por eso, después de reiniciar el celular (Termux:Boot lo arranca en modo lento), abre Termux y escribe `bot iniciar`. `bot` te dice en qué modo está.

Actualizar: desde la PC se envía el código con `git push celular main`; luego `bot iniciar` en el celular.

## Seguridad en el celular

- Usa el celular **solo** para esto: sin otras cuentas ni apps.
- Ponle bloqueo de pantalla.
- `.env` y `session/` quedan con permisos solo para Termux (`chmod 600` / carpeta `700`). Otras apps de Android no pueden leer la carpeta de Termux.
- El SSH del paso 4 pide contraseña y solo se alcanza desde tu Wi-Fi. Si no lo usas, no corras `sshd`.
- Los videos temporales se borran al terminar cada trabajo, igual que en la PC.

## Limitaciones

- Depende de la luz y el internet de tu casa. Tras un apagón, el bot vuelve solo cuando el celular enciende (paso 9).
- Batería siempre enchufada: un celular viejo puede hincharse con los años. Si notas la batería abultada, desconéctalo y retíralo.
- La velocidad depende del celular; no está medida.
