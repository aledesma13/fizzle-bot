# Imagen del bot. Funciona en x86 (tu PC) y en ARM (Oracle Ampere): la imagen base de Node es multiplataforma.
#
#   docker compose up -d --build                     -> construye y arranca
#   docker build --target test .                     -> corre todas las pruebas dentro de la imagen

# ---- Base: Node 22 + FFmpeg + dependencias de producción ----
# Versión exacta (no "latest" ni "22"): una reconstrucción da siempre la misma base. Para subirla, cambia este número.
FROM node:22.24.0-trixie-slim AS base

# FFmpeg de Debian 13 (7.1, con libwebp 1.5 y libopus 1.5). tini reenvía las señales para que el cierre ordenado funcione.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
# COPY conserva los permisos del servidor. Si el código se bajó con "umask 077", el usuario "node" no podría leerlo.
RUN chmod -R a+rX package.json package-lock.json src

# ---- Pruebas: unitarias e integración con el FFmpeg real de la imagen ----
FROM base AS test
COPY test ./test
RUN npm test

# ---- Final: lo que corre en el servidor ----
FROM base AS runtime
# npm y yarn solo hacen falta para construir. El bot no los usa y traían vulnerabilidades propias (Trivy).
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && node --version
# /data guarda la sesión de WhatsApp (volumen). El usuario "node" no es root.
RUN mkdir -p /data/session && chown -R node:node /data && chmod 700 /data/session
USER node
ENV SESSION_DIR=/data/session
VOLUME ["/data"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/index.js"]
