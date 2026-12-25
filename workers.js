// Long-lived PowerShell JSON-line workers (one process per helper script).
// Each command line has an "id"; each response line echoes that "id".
const { spawn } = require('child_process');
const logger = require('./logger');

const BACKOFF_MS = [2000, 4000, 8000, 30000];
const REQUEST_TIMEOUT_MS = 8000;

class PowerShellWorker {
  constructor(name, scriptPath, getScriptPath) {
    this.name = name;
    this.scriptPath = scriptPath;
    this.getScriptPath = getScriptPath;
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = '';
    this.backoffIndex = 0;
    this.restartTimer = null;
    this.stopped = false;
    this.startedAt = 0;
  }

  start() {
    if (this.stopped || this.child || this.restartTimer) return;
    const scriptPath = this.scriptPath || this.getScriptPath(`${this.name}.ps1`);
    const args = [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath, '-Worker'
    ];

    try {
      this.child = spawn('powershell.exe', args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      logger.log('error', `Failed to start ${this.name} worker: ${err.message}`);
      this.scheduleRestart();
      return;
    }

    this.startedAt = Date.now();
    this.buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');

    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, '').trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) this.handleLine(line);
      }
    });

    this.child.stderr.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) {
        logger.log('warn', `${this.name} worker stderr: ${text.slice(0, 400)}`);
      }
    });

    this.child.on('error', (err) => {
      logger.log('warn', `${this.name} worker error: ${err.message}`);
    });

    this.child.on('close', (code) => {
      const aliveMs = Date.now() - this.startedAt;
      this.child = null;
      this.rejectAll();
      if (this.stopped) return;
      if (aliveMs > 30000) this.backoffIndex = 0;
      this.scheduleRestart();
    });
  }

  handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (_err) {
      logger.log('warn', `${this.name} worker returned invalid JSON: ${line.slice(0, 200)}`);
      return;
    }
    const id = msg && msg.id;
    if (id === undefined || id === null) return;
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    this.backoffIndex = 0;
    entry.resolve(msg);
  }

  request(payload) {
    if (this.stopped) return Promise.resolve({ ok: false });
    this.start();
    if (!this.child) return Promise.resolve({ ok: false });

    return new Promise((resolve) => {
      const id = this.nextId++;
      const req = Object.assign({ id }, payload);
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          logger.log('warn', `${this.name} worker request ${id} timed out`);
          resolve({ ok: false, timedOut: true });
        }
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, { resolve, timer });
      try {
        this.child.stdin.write(JSON.stringify(req) + '\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        logger.log('warn', `${this.name} worker write failed: ${err.message}`);
        resolve({ ok: false });
      }
    });
  }

  rejectAll() {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false });
    }
    this.pending.clear();
  }

  scheduleRestart() {
    if (this.stopped || this.restartTimer) return;
    const delay = BACKOFF_MS[Math.min(this.backoffIndex, BACKOFF_MS.length - 1)];
    this.backoffIndex = Math.min(this.backoffIndex + 1, BACKOFF_MS.length - 1);
    logger.log('warn', `${this.name} worker exited; restarting in ${delay}ms`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, delay);
  }

  stop() {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.rejectAll();
    if (this.child) {
      try { this.child.kill(); } catch (_e) { /* ignore */ }
      this.child = null;
    }
  }
}

function createWorkerManager(getScriptPath) {
  const workers = Object.create(null);

  function getWorker(name) {
    if (!workers[name] || workers[name].stopped) {
      workers[name] = new PowerShellWorker(name, null, getScriptPath);
    }
    return workers[name];
  }

  return {
    startAll() {
      ['media', 'audio', 'system'].forEach((name) => getWorker(name).start());
    },
    request(name, payload) {
      return getWorker(name).request(payload);
    },
    stopAll() {
      Object.keys(workers).forEach((name) => {
        workers[name].stop();
        delete workers[name];
      });
    }
  };
}

module.exports = { createWorkerManager };
