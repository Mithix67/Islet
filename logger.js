const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_BYTES = 1024 * 1024; // 1 MB
const KEEP_BYTES = 512 * 1024; // 512 KB

let logPath = null;

function getLogPath() {
  if (!logPath) {
    const dir = app.getPath('logs');
    fs.mkdirSync(dir, { recursive: true });
    logPath = path.join(dir, 'island.log');
  }
  return logPath;
}

function trimIfNeeded(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    return;
  }
  if (stat.size <= MAX_BYTES) return;
  try {
    const buf = fs.readFileSync(filePath);
    const start = Math.max(0, buf.length - KEEP_BYTES);
    let slice = buf.slice(start);
    // Cut at a line boundary so we don't keep a partial line.
    const firstNewline = slice.indexOf(0x0a);
    if (firstNewline !== -1 && firstNewline < slice.length - 1) {
      slice = slice.slice(firstNewline + 1);
    }
    fs.writeFileSync(filePath, slice);
  } catch (err) {
    // If trimming fails, leave the file as-is.
    console.error('Logger trim failed:', err);
  }
}

function formatLine(level, message) {
  const ts = new Date().toISOString();
  return `[${ts}] [${level.toUpperCase()}] ${message}`;
}

function log(level, message) {
  const line = formatLine(level, message);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
  try {
    const filePath = getLogPath();
    trimIfNeeded(filePath);
    fs.appendFileSync(filePath, line + '\n', 'utf8');
  } catch (err) {
    console.error('Logger write failed:', err);
  }
}

function formatError(err) {
  if (err instanceof Error) {
    return `${err.stack || err.message}`;
  }
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch (_e) {
    return String(err);
  }
}

function installErrorHandlers() {
  process.on('uncaughtException', (err) => {
    log('error', `Uncaught exception: ${formatError(err)}`);
  });

  process.on('unhandledRejection', (reason) => {
    log('error', `Unhandled rejection: ${formatError(reason)}`);
  });
}

module.exports = {
  log,
  installErrorHandlers,
  getLogPath
};
