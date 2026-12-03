/**
 * Logs mínimos y sin datos sensibles: los números se acortan a sus 4 últimos dígitos
 * y nunca se escribe el contenido de los mensajes ni las claves de la sesión.
 */

/** "5491122334455@s.whatsapp.net" -> "…4455" */
export function maskJid(jid) {
  const user = String(jid ?? '').split('@')[0].split(':')[0];
  return user ? `…${user.slice(-4)}` : '?';
}

let debugEnabled = false;
export const setDebug = (value) => { debugEnabled = Boolean(value); };

function write(level, text) {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${text}`;
  (level === 'ERROR' ? console.error : console.log)(line);
}

export const log = {
  info: (text) => write('INFO', text),
  warn: (text) => write('WARN', text),
  error: (text) => write('ERROR', text),
  debug: (text) => { if (debugEnabled) write('DEBUG', text); },
};

/**
 * Logger "mudo" con la forma que espera Baileys (estilo pino).
 * Evita añadir pino como dependencia: Baileys escribe mucho y puede incluir datos de mensajes.
 */
export function silentLogger() {
  const noop = () => {};
  const logger = { level: 'silent', trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop };
  logger.child = () => logger;
  return logger;
}
