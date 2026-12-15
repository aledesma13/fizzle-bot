/**
 * Punto de entrada: carga la configuración, comprueba FFmpeg, limpia restos y conecta con WhatsApp.
 */
import fs from 'node:fs';
import { cleanLeftovers, createBot } from './bot.js';
import { loadConfig } from './config.js';
import { createFfmpeg } from './ffmpeg.js';
import { log, setDebug } from './log.js';
import { connect } from './whatsapp.js';
import { proto } from '@whiskeysockets/baileys';
import { installStickerInspector } from './inspect.js';

async function main() {
  if (fs.existsSync('.env')) process.loadEnvFile('.env');
  const config = loadConfig();
  setDebug(config.debug);
  if (config.debug) installStickerInspector(proto, (tree) => log.debug(`Estructura de un sticker recibido:\n${tree}`));

  const tools = createFfmpeg({ ffmpegPath: config.ffmpegPath, ffprobePath: config.ffprobePath, timeoutMs: config.ffmpegTimeoutMs, threads: config.ffmpegThreads });
  log.info(`FFmpeg: ${await tools.assertReady()}`);

  const removed = cleanLeftovers();
  if (removed) log.info(`Borré ${removed} carpeta(s) temporal(es) de una ejecución anterior.`);

  log.info(`Números autorizados: ${config.allowedNumbers.size}. Máximo ${config.maxSeconds} s, ` +
    `${Math.round(config.maxVideoBytes / 1048576)} MB. Formato: ${config.stickerFormat}.`);

  let bot;
  const connection = connect({ sessionDir: config.sessionDir, healthFile: config.healthFile, onMessage: (message) => bot.onMessage(message) });
  bot = createBot(config, tools, connection);

  const shutdown = async (signal) => {
    log.info(`Recibí ${signal}: termino el video en curso y cierro.`);
    connection.stop();
    await Promise.race([bot.idle(), new Promise((resolve) => setTimeout(resolve, 15_000))]);
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error) => {
  log.error(error.message);
  process.exit(1);
});
