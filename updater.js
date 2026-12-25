const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

let logger = null;
let onStatus = null;
let notify = null;
let inProgress = false;
let intervalHandle = null;
let timeoutHandle = null;
let readyVersion = null;

function sendStatus(status) {
  if (typeof onStatus === 'function') onStatus(status);
}

function initUpdater({ onStatus: onStatusCb, notify: notifyCb, logger: loggerCb }) {
  onStatus = onStatusCb;
  notify = notifyCb;
  logger = loggerCb;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = logger;

  autoUpdater.on('checking-for-update', () => {
    logger.log('info', 'Updater: checking for update');
    sendStatus({ status: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    logger.log('info', `Updater: update available ${info.version}`);
    sendStatus({ status: 'available', version: info.version });
  });

  autoUpdater.on('update-not-available', () => {
    logger.log('info', 'Updater: update not available');
    sendStatus({ status: 'up-to-date' });
  });

  let lastProgressTime = 0;
  let lastPercent = null;
  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.round(progress.percent);
    const now = Date.now();
    if (lastPercent !== null && percent - lastPercent < 10 && now - lastProgressTime < 5000) {
      return;
    }
    lastProgressTime = now;
    lastPercent = percent;
    logger.log('info', `Updater: downloading ${percent}%`);
    sendStatus({ status: 'downloading', percent });
  });

  autoUpdater.on('update-downloaded', (info) => {
    readyVersion = info.version;
    logger.log('info', `Updater: downloaded ${info.version}`);
    if (typeof notify === 'function') {
      notify(`Island ${info.version} is ready. Restart to update.`);
    }
    sendStatus({ status: 'ready', version: info.version });
  });

  autoUpdater.on('error', (err) => {
    logger.log('error', `Updater error: ${err && err.message ? err.message : err}`);
    sendStatus({ status: 'error' });
  });

  async function checkNow() {
    if (!app.isPackaged) {
      logger.log('info', 'Updater: updates only available in installed app');
      return { status: 'dev' };
    }
    if (inProgress) {
      return { status: 'in-progress' };
    }
    inProgress = true;
    try {
      await autoUpdater.checkForUpdates();
      return { status: 'ok' };
    } catch (err) {
      logger.log('error', `Updater check failed: ${err && err.message ? err.message : err}`);
      sendStatus({ status: 'error' });
      return { status: 'error' };
    } finally {
      inProgress = false;
    }
  }

  function installNow() {
    if (!app.isPackaged) return;
    if (readyVersion) {
      autoUpdater.quitAndInstall();
    }
  }

  function scheduleChecks() {
    if (intervalHandle) clearInterval(intervalHandle);
    if (timeoutHandle) clearTimeout(timeoutHandle);
    timeoutHandle = setTimeout(() => {
      const s = require('./settings').get();
      if (s.autoUpdate === false) return;
      checkNow().catch(() => {});
    }, 20000);
    intervalHandle = setInterval(() => {
      const s = require('./settings').get();
      if (s.autoUpdate === false) return;
      checkNow().catch(() => {});
    }, 6 * 60 * 60 * 1000);
  }

  app.on('before-quit', () => {
    if (intervalHandle) clearInterval(intervalHandle);
    if (timeoutHandle) clearTimeout(timeoutHandle);
  });

  scheduleChecks();

  return { checkNow, installNow };
}

module.exports = { initUpdater };
