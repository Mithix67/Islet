const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');

let logger = null;
let onStatus = null;
let notify = null;
let inProgress = false;
let intervalHandle = null;
let timeoutHandle = null;
let readyVersion = null;
let dismissedVersion = null;
let trayTooltipFn = null;

function sendStatus(status) {
  if (typeof onStatus === 'function') onStatus(status);
}

function setTrayTooltip(text) {
  if (typeof trayTooltipFn === 'function') trayTooltipFn(text);
}

function initUpdater({ onStatus: onStatusCb, notify: notifyCb, logger: loggerCb, setTrayTooltip: trayCb }) {
  onStatus = onStatusCb;
  notify = notifyCb;
  logger = loggerCb;
  trayTooltipFn = trayCb;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = {
    info: (m) => logger.log('INFO', String(m)),
    warn: (m) => logger.log('WARN', String(m)),
    error: (m) => logger.log('ERROR', String(m)),
    debug: (m) => logger.log('DEBUG', String(m))
  };

  autoUpdater.on('checking-for-update', () => {
    logger.log('info', 'Updater: checking for update');
    sendStatus({ status: 'checking' });
  });

  autoUpdater.on('update-available', async (info) => {
    logger.log('info', `Updater: update available ${info.version}`);
    sendStatus({ status: 'available', version: info.version });

    if (dismissedVersion === info.version) {
      logger.log('info', `Updater: update ${info.version} previously dismissed this session`);
      return;
    }

    try {
      const result = await dialog.showMessageBox({
        type: 'question',
        title: 'Island update available',
        message: `Island ${info.version} is available. Install now?`,
        buttons: ['Install now', 'Later'],
        defaultId: 0,
        cancelId: 1
      });
      if (result.response === 0) {
        logger.log('info', `Updater: user chose install for ${info.version}`);
        autoUpdater.downloadUpdate().catch((err) => {
          logger.log('error', `Updater download failed: ${err && err.message ? err.message : err}`);
          sendStatus({ status: 'error' });
        });
      } else {
        dismissedVersion = info.version;
        logger.log('info', `Updater: user deferred ${info.version}`);
      }
    } catch (err) {
      logger.log('error', `Updater dialog failed: ${err && err.message ? err.message : err}`);
      if (typeof notify === 'function') {
        notify(`Island ${info.version} is available.`);
      }
    }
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
    setTrayTooltip(`Island - Downloading ${percent}%`);
  });

  autoUpdater.on('update-downloaded', async (info) => {
    readyVersion = info.version;
    logger.log('info', `Updater: downloaded ${info.version}`);
    sendStatus({ status: 'ready', version: info.version });
    setTrayTooltip('Island - Update ready');

    try {
      const result = await dialog.showMessageBox({
        type: 'question',
        title: 'Island update ready',
        message: `Island ${info.version} is ready. Restart now to finish installing?`,
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1
      });
      if (result.response === 0) {
        logger.log('info', `Updater: user chose restart for ${info.version}`);
        autoUpdater.quitAndInstall();
      } else {
        logger.log('info', `Updater: user deferred restart for ${info.version}`);
      }
    } catch (err) {
      logger.log('error', `Updater dialog failed: ${err && err.message ? err.message : err}`);
      if (typeof notify === 'function') {
        notify(`Island ${info.version} is ready. Restart to update.`);
      }
    }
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
    } else {
      autoUpdater.downloadUpdate().catch((err) => {
        logger.log('error', `Updater download failed: ${err && err.message ? err.message : err}`);
        sendStatus({ status: 'error' });
      });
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
