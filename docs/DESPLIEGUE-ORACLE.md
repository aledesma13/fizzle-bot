# Desplegar FizzleBot en Oracle Cloud (gratis)

> **Nota (2026-12-15):** no se usó (el registro de Oracle falló). `compose.yaml` ahora guarda la sesión en `./data` en vez de un volumen con nombre; los comandos actuales están en `bot.sh`.

Al terminar tendrás el bot corriendo 24/7 en un servidor de Oracle, sin depender de tu PC.
Tiempo estimado: 45–60 minutos la primera vez.

> **Lo que haces tú y no yo:** crear la cuenta de Oracle, poner la tarjeta de verificación, escanear el QR.
> **Nunca** compartas en un chat la carpeta `session/`, el archivo `.env` con datos reales, claves SSH privadas ni códigos de verificación.

## Antes de empezar: lo que hay que saber

- **Es gratis solo dentro de los límites "Always Free".** Oficialmente las máquinas ARM (Ampere A1) incluyen hasta 4 núcleos y 24 GB de RAM. En 2026 hay reportes de usuarios (no confirmados por Oracle) de que el tope real bajó a **2 núcleos y 12 GB**. Por eso esta guía usa **2 núcleos y 12 GB**: está dentro de ambos límites.
- **Oracle puede reclamar máquinas "inactivas":** si en 7 días el uso de CPU (percentil 95) queda por debajo del 20 %. Un bot personal pasa casi todo el tiempo en reposo, así que **puede pasar**. Si ocurre, recreas la máquina con esta misma guía y escaneas el QR otra vez. Oracle avisa por correo antes de reclamar.
- **La región de origen ("home region") no se puede cambiar después**, y las máquinas gratis solo existen ahí. Si una región da el error *Out of host capacity* al crear la máquina, hay que reintentar más tarde.
- Fuente oficial de los límites: <https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm>. Revísala por si cambió.

---

## 1. Crear la cuenta (tú)

1. Entra a <https://www.oracle.com/cloud/free/> y pulsa **Start for free**.
2. Elige una **home region** cercana, por ejemplo *US East (Ashburn)*.
3. Oracle pide una tarjeta para verificar identidad. Quédate en el plan **Free Tier** y **no** pases a *Pay As You Go* sin pensarlo: con ese plan sí te pueden cobrar si te sales de lo gratis.

## 2. Crear tu llave SSH (en tu PC)

La llave SSH es lo que te deja entrar al servidor. La parte **pública** (`.pub`) se le da a Oracle; la **privada** no sale nunca de tu PC.

En PowerShell:

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\oracle_fizzlebot -C fizzlebot
```

Puedes ponerle contraseña, que es lo recomendado. Luego copia el contenido de la parte pública:

```powershell
Get-Content $HOME\.ssh\oracle_fizzlebot.pub | Set-Clipboard
```

## 3. Crear la máquina (tú, en la consola de Oracle)

Menú ☰ → **Compute** → **Instances** → **Create instance**.

| Campo | Valor |
|---|---|
| Name | `fizzlebot` |
| Image | **Canonical Ubuntu 24.04** (la que no dice *Minimal*) |
| Shape | **Ampere** → `VM.Standard.A1.Flex` → **2 OCPU, 12 GB** |
| Networking | Crear una VCN nueva con subred pública y **Assign a public IPv4 address** activado |
| Add SSH keys | **Paste public keys** → pega lo que copiaste en el paso 2 |
| Boot volume | Deja el tamaño por defecto (~47 GB; lo gratis llega a 200 GB en total) |

Pulsa **Create**. Cuando diga **Running**, anota la **Public IP address**.

**Puertos:** el bot solo hace conexiones *salientes* hacia WhatsApp. No hay que abrir ningún puerto; la regla por defecto (solo SSH, puerto 22) basta.

## 4. Entrar al servidor

```powershell
ssh -i $HOME\.ssh\oracle_fizzlebot ubuntu@TU_IP_PUBLICA
```

La primera vez pregunta si confías en el servidor: escribe `yes`. Todo lo que sigue se escribe **dentro del servidor**.

## 5. Preparar el servidor

```bash
sudo apt update && sudo apt -y upgrade
sudo apt install -y docker.io docker-compose-v2 git unattended-upgrades
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu
exit
```

Vuelve a entrar con el mismo `ssh` del paso 4 para que tome el permiso de Docker. Comprueba:

```bash
docker compose version
```

`unattended-upgrades` instala solo las actualizaciones de seguridad de Ubuntu.

## 6. Bajar el código desde tu GitHub privado

Usaremos una **deploy key**: una llave que solo sirve para *leer* este repositorio. Si alguien entrara al servidor, no podría tocar el resto de tu cuenta de GitHub.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_fizzlebot -N "" -C fizzlebot-oracle
cat ~/.ssh/github_fizzlebot.pub
```

Copia esa línea y ve a GitHub: repositorio **fizzlebot** → **Settings** → **Deploy keys** → **Add deploy key**. Ponle de título `oracle`, pega la línea y deja **Allow write access desmarcado**.

De vuelta en el servidor:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_fizzlebot
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config
git clone https://github.com/aledesma13/fizzle-bot.git fizzlebot
cd fizzlebot
```

## 7. Configurar el bot

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Pon tus números en `ALLOWED_NUMBERS`, igual que en tu PC, y deja `DEBUG=false`. No hace falta tocar `SESSION_DIR` ni `FFMPEG_PATH`: Docker ya los define. Para guardar en nano: `Ctrl+O`, `Enter`, `Ctrl+X`.

## 8. Apagar el bot de tu PC

Si dos copias del bot están conectadas al mismo tiempo, los dos responderían o WhatsApp desconectaría una. **Cierra el bot de tu PC antes de seguir.**

## 9. Arrancar y vincular con QR

```bash
docker compose up -d --build
docker compose logs -f
```

La primera construcción tarda unos minutos. Cuando aparezca el QR, en el teléfono **del bot** ve a WhatsApp → **Dispositivos vinculados** → **Vincular un dispositivo** y escanéalo. Si el QR se ve deformado, agranda la ventana o achica la letra de la terminal.

Cuando el log diga `Conectado a WhatsApp.`, manda un video de prueba. Sal de los logs con `Ctrl+C`; el bot sigue corriendo.

En el teléfono del bot ya puedes **desvincular el dispositivo viejo** (el de tu PC). En tu PC puedes borrar la carpeta `session/` del proyecto.

## 10. Uso diario

| Quiero… | Comando (dentro de `~/fizzlebot`) |
|---|---|
| Ver logs | `docker compose logs -f --tail 100` |
| Reiniciar | `docker compose restart` |
| Detener | `docker compose down` |
| Actualizar a la última versión de GitHub | `git pull && docker compose up -d --build` |
| Correr las pruebas en el servidor | `docker build --target test .` |
| Ver memoria y CPU | `docker stats --no-stream` |
| Desvincular y empezar de cero | `docker compose down -v` (borra la sesión: hay que escanear el QR otra vez) |

Si el servidor se reinicia, el bot vuelve solo (`restart: unless-stopped`).

## 11. Si Oracle reclama o borra la máquina

1. Repite los pasos 3 a 9. La deploy key de GitHub hay que crearla de nuevo (paso 6) y borrar la vieja en GitHub.
2. En el teléfono del bot, desvincula el dispositivo viejo.

## Seguridad: qué protege esta configuración

- **El contenedor no es root** (usuario `node`), no tiene privilegios del kernel (`cap_drop: ALL`, `no-new-privileges`) y su sistema de archivos es de **solo lectura**.
- **Los videos temporales viven en memoria** (`tmpfs`) y se borran al terminar cada trabajo; al reiniciar el contenedor desaparece cualquier resto.
- **`.env` y la sesión no entran en la imagen** (`.dockerignore`). La sesión vive en un volumen de Docker que solo ve este contenedor.
- **No hay puertos abiertos** aparte de SSH, que solo acepta tu llave.
- **Los logs están limitados** a 3 archivos de 5 MB y acortan los números de teléfono.
