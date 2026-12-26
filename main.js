const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, screen, shell, nativeImage, Notification, dialog, session, desktopCapturer } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const si = require('systeminformation');

const logger = require('./logger');
const settingsStore = require('./settings');
const { createWorkerManager } = require('./workers');
const { initUpdater } = require('./updater');

logger.installErrorHandlers();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let tray = null;
let currentHotkey = null;
let currentMicHotkey = null;
let isPinned = true;
let isQuitting = false;
let isExpandedState = false;
let updateReady = false;
let activeTab = 'home';
let isWindowVisible = false;
let networkInterfaceName = null;

const WINDOW_WIDTH = 780;
const WINDOW_HEIGHT = 420;

let lastStats = { cpu: 0, ram: 0, net: { down: 0, up: 0 }, offline: false };
let lastBattery = { hasBattery: false, percent: null, isCharging: false };
let lastBluetooth = [];
let lastWeather = {
  configured: false,
  city: '',
  tempC: null,
  feelsLikeC: null,
  humidity: null,
  windKmh: null,
  isDay: true,
  label: '',
  icon: 'unknown',
  offline: false
};
let lastMedia = { status: 'none' };
let lastAudio = { status: 'ok', defaultId: null, devices: [], loading: true };
let lastMic = { status: 'unavailable', muted: false, level: 0, name: '' };
let audioCache = { loaded: false, defaultId: null, devices: [], updatedAt: 0 };
let audioCacheTimer = null;
let lastQuick = { wifi: null, bluetooth: null, dnd: false, nightLight: null };
let lastSentStats = null;
let lastMediaSig = '';
let updaterHandle = null;
let captureWindow = null;

const pollTimers = Object.create(null);
let mediaBackoffMs = 1000;
let mediaPolling = false;
let peakTimer = null;
let audioPolling = false;
let systemPolling = false;
let micPolling = false;

function getScriptPath(scriptName) {
  const base = path.join(__dirname, 'scripts', scriptName);
  if (app.isPackaged) {
    return base.replace('app.asar', 'app.asar.unpacked');
  }
  return base;
}

const workers = createWorkerManager(getScriptPath);

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send(channel, payload);
  }
}

function isPositionOnScreen(x, y) {
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    return (
      x >= area.x - 100 &&
      x <= area.x + area.width - 100 &&
      y >= area.y - 20 &&
      y <= area.y + area.height - 50
    );
  });
}

function getDefaultPosition() {
  const primary = screen.getPrimaryDisplay();
  const area = primary.workArea;
  const x = Math.round(area.x + (area.width - WINDOW_WIDTH) / 2);
  const y = Math.round(area.y + 6);
  return { x, y };
}

function getWindowPosition() {
  const s = settingsStore.get();
  if (typeof s.pillX === 'number' && typeof s.pillY === 'number' && isPositionOnScreen(s.pillX, s.pillY)) {
    return { x: Math.round(s.pillX), y: Math.round(s.pillY) };
  }
  return getDefaultPosition();
}

function ensureWindowOnScreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [x, y] = mainWindow.getPosition();
  if (!isPositionOnScreen(x, y)) {
    const pos = getDefaultPosition();
    mainWindow.setPosition(pos.x, pos.y);
    settingsStore.update({ pillX: pos.x, pillY: pos.y });
    logger.log('info', 'Window was off-screen. Reset to top-center of primary display.');
  }
}

function getSettingsForRenderer() {
  return { ...settingsStore.get(), isPackaged: app.isPackaged };
}

function createCaptureWindow() {
  if (captureWindow) return;
  captureWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'capture-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  captureWindow.loadFile(path.join(__dirname, 'capture.html'));
}

function createWindow() {
  const pos = getWindowPosition();

  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true
    }
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.showInactive();
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  });

  mainWindow.on('show', () => {
    sendToRenderer('ui:visible');
    startAllPolling();
  });

  mainWindow.on('hide', () => {
    sendToRenderer('ui:hidden');
    stopAllPolling();
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      hideWindow();
    }
  });

  mainWindow.on('blur', () => {
    sendToRenderer('ui:collapse');
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger.log('error', `Render process gone: ${details.reason} (${details.exitCode}). Recreating window.`);
    const wasExpanded = isExpandedState;
    stopAllPolling();
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.destroy();
      }
    } catch (err) {
      logger.log('error', `Failed to destroy old window: ${err.message}`);
    }
    mainWindow = null;
    isExpandedState = false;
    activeTab = 'home';
    createWindow();
    mainWindow.webContents.once('did-finish-load', () => {
      if (wasExpanded) {
        sendToRenderer('ui:expand');
      }
    });
  });

  mainWindow.webContents.on('did-finish-load', () => {
    sendToRenderer('settings', getSettingsForRenderer());
    sendToRenderer('stats', statsPayload());
    sendToRenderer('weather', lastWeather);
    sendToRenderer('audio', lastAudio);
    sendToRenderer('system', lastQuick);
    sendToRenderer('media', lastMedia);
    sendToRenderer('mic', lastMic);
    sendToRenderer('ui:pin', { pinned: isPinned });
  });
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (!mainWindow.isVisible()) {
    mainWindow.showInactive();
  }
}

function hideWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible()) {
    hideWindow();
  } else {
    showWindow();
    sendToRenderer('ui:expand');
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const s = settingsStore.get();
  const menu = Menu.buildFromTemplate([
    {
      label: isExpandedState ? 'Hide Island' : 'Show / Hide',
      click: () => {
        if (isExpandedState) {
          sendToRenderer('ui:collapse');
        } else {
          showWindow();
          sendToRenderer('ui:expand');
        }
      }
    },
    {
      label: 'Toggle string lights',
      type: 'checkbox',
      checked: Boolean(s.lightsOn),
      click: (item) => {
        const next = settingsStore.update({ lightsOn: item.checked });
        sendToRenderer('settings', { ...next, isPackaged: app.isPackaged });
        updateTrayMenu();
      }
    },
    {
      label: app.isPackaged ? 'Start with Windows' : 'Start with Windows (installed app only)',
      type: 'checkbox',
      checked: Boolean(s.startWithWindows),
      enabled: app.isPackaged,
      click: (item) => {
        applyStartWithWindows(item.checked);
        updateTrayMenu();
      }
    },
    {
      label: 'Open log folder',
      click: () => {
        shell.openPath(app.getPath('logs'));
      }
    },
    {
      label: app.isPackaged ? 'Check for updates' : 'Check for updates (installed app only)',
      enabled: app.isPackaged,
      click: () => {
        if (updaterHandle) updaterHandle.checkNow();
      }
    },
    {
      label: 'Restart to update',
      visible: updateReady,
      click: () => {
        if (updaterHandle) updaterHandle.installNow();
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'tray.png');
  let icon;
  try {
    icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      icon = nativeImage.createEmpty();
    }
  } catch (err) {
    logger.log('error', `Failed to load tray icon: ${err.message}`);
    icon = nativeImage.createEmpty();
  }
  tray = new Tray(icon);
  tray.setToolTip('Island');
  updateTrayMenu();
  tray.on('click', () => {
    toggleWindowVisibility();
  });
}

function applyStartWithWindows(value) {
  const enabled = Boolean(value);
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: ['--hidden']
      });
    } catch (err) {
      logger.log('error', `Failed to set login item: ${err.message}`);
    }
  }
  const next = settingsStore.update({ startWithWindows: enabled });
  sendToRenderer('settings', { ...next, isPackaged: app.isPackaged });
}

function syncStartWithWindows() {
  if (!app.isPackaged) return;
  try {
    const login = app.getLoginItemSettings();
    const actual = Boolean(login.openAtLogin);
    const s = settingsStore.get();
    if (s.startWithWindows !== actual) {
      settingsStore.update({ startWithWindows: actual });
      logger.log('info', `Synced startWithWindows to ${actual} from system.`);
    }
  } catch (err) {
    logger.log('error', `Failed to read login item settings: ${err.message}`);
  }
}

function showHotkeyNotification(hotkey) {
  try {
    if (Notification.isSupported()) {
      const n = new Notification({
        title: 'Island',
        body: `Shortcut ${hotkey} is used by another app. Change it in Settings.`
      });
      n.show();
    }
  } catch (err) {
    logger.log('error', `Failed to show notification: ${err.message}`);
  }
}

function registerHotkey(hotkey) {
  const next = (hotkey || '').trim() || 'Control+Alt+I';
  if (currentHotkey) {
    try {
      globalShortcut.unregister(currentHotkey);
    } catch (err) {
      // ignore
    }
    currentHotkey = null;
  }
  try {
    const ok = globalShortcut.register(next, () => {
      sendToRenderer('ui:toggle');
    });
    if (!ok) {
      logger.log('warn', `Hotkey registration failed for: ${next}`);
      showHotkeyNotification(next);
      return false;
    }
    currentHotkey = next;
    logger.log('info', `Hotkey registered: ${next}`);
    return true;
  } catch (err) {
    logger.log('error', `Hotkey registration error for ${next}: ${err.message}`);
    showHotkeyNotification(next);
    return false;
  }
}

function normalizeMicPayload(data) {
  const d = data && typeof data === 'object' ? data : {};
  return {
    status: typeof d.status === 'string' ? d.status : 'error',
    muted: Boolean(d.muted),
    level: Math.min(100, Math.max(0, Math.round(Number(d.level) || 0))),
    name: typeof d.name === 'string' ? d.name : '',
    devices: Array.isArray(d.devices) ? d.devices : undefined,
    defaultId: typeof d.defaultId === 'string' ? d.defaultId : undefined
  };
}

async function sendMicCommand(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const command = ['get', 'set-mute', 'list', 'set-default'].includes(p.command) ? p.command : 'get';
  const req = { action: 'mic', command };
  if (command === 'set-mute') {
    if (typeof p.value !== 'boolean') return { ok: false, data: lastMic };
    req.value = p.value;
  } else if (command === 'set-default') {
    if (typeof p.deviceId !== 'string' || !p.deviceId) return { ok: false, data: lastMic };
    req.deviceId = p.deviceId;
  }
  try {
    const res = await workers.request('audio', req);
    if (!res || typeof res.status !== 'string') return { ok: false, data: lastMic };
    lastMic = normalizeMicPayload(res);
    sendToRenderer('mic', lastMic);
    return { ok: lastMic.status === 'ok' || lastMic.status === 'unavailable', data: lastMic };
  } catch (err) {
    logger.log('warn', `Mic command failed: ${err.message}`);
    return { ok: false, data: lastMic };
  }
}

async function toggleMicMute() {
  const current = await sendMicCommand({ command: 'get' });
  const muted = Boolean(current.data && current.data.muted);
  return sendMicCommand({ command: 'set-mute', value: !muted });
}

function registerMicHotkey(hotkey) {
  const next = (hotkey || '').trim() || 'Control+Alt+M';
  if (currentMicHotkey) {
    try {
      globalShortcut.unregister(currentMicHotkey);
    } catch (err) {
      // ignore
    }
    currentMicHotkey = null;
  }
  try {
    const ok = globalShortcut.register(next, () => {
      toggleMicMute().catch((err) => {
        logger.log('warn', `Mic hotkey toggle failed: ${err.message}`);
      });
    });
    if (!ok) {
      logger.log('warn', `Mic hotkey registration failed for: ${next}`);
      showHotkeyNotification(next);
      return false;
    }
    currentMicHotkey = next;
    logger.log('info', `Mic hotkey registered: ${next}`);
    return true;
  } catch (err) {
    logger.log('error', `Mic hotkey registration error for ${next}: ${err.message}`);
    showHotkeyNotification(next);
    return false;
  }
}

function setupIpc() {
  ipcMain.on('ui:interactive', (_event, value) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setIgnoreMouseEvents(!Boolean(value), { forward: true });
  });

  ipcMain.on('ui:expanded', (_event, value) => {
    const next = Boolean(value);
    const changed = next !== isExpandedState;
    isExpandedState = next;
    updateTrayMenu();
    if (changed) reconfigurePolls();
  });

  ipcMain.on('ui:active-tab', (_event, tab) => {
    if (typeof tab !== 'string' || !tab) return;
    const changed = tab !== activeTab;
    activeTab = tab;
    if (changed) reconfigurePolls();
  });

  ipcMain.on('ui:move-by', (_event, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!payload || typeof payload.dx !== 'number' || typeof payload.dy !== 'number') return;
    const [x, y] = mainWindow.getPosition();
    mainWindow.setPosition(Math.round(x + payload.dx), Math.round(y + payload.dy));
  });

  ipcMain.on('ui:drag-end', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [x, y] = mainWindow.getPosition();
    settingsStore.update({ pillX: x, pillY: y });
  });

  ipcMain.handle('ui:pin', () => {
    isPinned = !isPinned;
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setAlwaysOnTop(isPinned, 'screen-saver');
      } catch (err) {
        logger.log('warn', `Failed to set always-on-top: ${err.message}`);
      }
    }
    sendToRenderer('ui:pin', { pinned: isPinned });
    return { pinned: isPinned };
  });

  ipcMain.handle('mic:command', (_event, payload) => {
    return sendMicCommand(payload);
  });

  ipcMain.handle('quick-app:open', (_event, index) => {
    const apps = settingsStore.get().quickApps;
    const item = Array.isArray(apps) ? apps[Number(index)] : null;
    if (!item || typeof item.target !== 'string' || !item.target.trim()) {
      return { ok: false };
    }
    const target = item.target.trim();
    try {
      if (/^[A-Za-z]:[\\/]/.test(target)) {
        shell.openPath(target).catch((err) => {
          logger.log('warn', `Failed to open quick app path: ${err.message}`);
        });
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
        shell.openExternal(target).catch((err) => {
          logger.log('warn', `Failed to open quick app URL: ${err.message}`);
        });
      } else {
        const child = spawn(target, [], { detached: true, stdio: 'ignore', windowsHide: false });
        child.on('error', (err) => {
          logger.log('warn', `Failed to launch quick app ${target}: ${err.message}`);
        });
        child.unref();
      }
      return { ok: true };
    } catch (err) {
      logger.log('warn', `Failed to open quick app: ${err.message}`);
      return { ok: false };
    }
  });

  ipcMain.handle('app:quit', async () => {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Cancel', 'Quit Island'],
      defaultId: 0,
      cancelId: 0,
      message: 'Quit Island?',
      detail: 'Island will close and stop running in the tray.'
    });
    if (result.response === 1) {
      isQuitting = true;
      app.quit();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.on('media:command', (_event, cmd) => {
    const allowed = ['play', 'pause', 'next', 'previous'];
    if (!allowed.includes(cmd)) return;
    workers.request('media', { action: 'command', command: cmd }).then((res) => {
      if (res && (res.status === 'ok' || res.status === 'none')) {
        lastMedia = res;
        sendMediaToRenderer();
      }
    }).catch((err) => {
      logger.log('error', `Media command failed: ${err.message}`);
    });
  });

  ipcMain.handle('settings:get', () => {
    return getSettingsForRenderer();
  });

  ipcMain.handle('settings:set', (_event, partial) => {
    const safePartial = (partial && typeof partial === 'object') ? partial : {};
    if (Array.isArray(safePartial.quickApps)) {
      const defaults = settingsStore.DEFAULTS.quickApps;
      safePartial.quickApps = safePartial.quickApps.slice(0, 5).map((item, i) => ({
        label: String((item && item.label) || defaults[i].label),
        target: String((item && item.target) || defaults[i].target)
      }));
    }
    const before = settingsStore.get();
    const next = settingsStore.update(safePartial);

    if (Object.prototype.hasOwnProperty.call(safePartial, 'hotkey') && safePartial.hotkey !== before.hotkey) {
      registerHotkey(next.hotkey);
    }

    if (Object.prototype.hasOwnProperty.call(safePartial, 'micHotkey') && safePartial.micHotkey !== before.micHotkey) {
      registerMicHotkey(next.micHotkey);
    }

    if (Object.prototype.hasOwnProperty.call(safePartial, 'startWithWindows') && safePartial.startWithWindows !== before.startWithWindows) {
      applyStartWithWindows(next.startWithWindows);
    }

    const locationChanged = (
      Object.prototype.hasOwnProperty.call(safePartial, 'city') ||
      Object.prototype.hasOwnProperty.call(safePartial, 'latitude') ||
      Object.prototype.hasOwnProperty.call(safePartial, 'longitude')
    );
    if (locationChanged) {
      refreshWeather().catch((err) => {
        logger.log('error', `Weather refresh after settings change failed: ${err.message}`);
      });
    }

    const payload = { ...next, isPackaged: app.isPackaged };
    sendToRenderer('settings', payload);
    updateTrayMenu();
    return payload;
  });

  ipcMain.handle('weather:search', (_event, query) => {
    return searchWeatherCity(query);
  });

  ipcMain.handle('audio:command', async (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    if (p.action === 'list') {
      if (!audioCache.loaded) {
        await refreshAudioDevices();
      }
      lastAudio = { status: 'ok', defaultId: audioCache.defaultId, devices: audioCache.devices };
      sendToRenderer('audio', lastAudio);
      return { ok: true, data: lastAudio };
    }
    let req = null;

    if (p.action === 'set-volume') {
      const volume = Number(p.volume);
      if (typeof p.deviceId !== 'string' || !p.deviceId || !Number.isFinite(volume)) {
        return { ok: false, data: lastAudio };
      }
      req = { action: 'set-volume', deviceId: p.deviceId, volume: Math.round(Math.min(100, Math.max(0, volume))) };
    } else if (p.action === 'set-mute') {
      if (typeof p.deviceId !== 'string' || !p.deviceId || typeof p.muted !== 'boolean') {
        return { ok: false, data: lastAudio };
      }
      req = { action: 'set-mute', deviceId: p.deviceId, muted: p.muted };
    } else if (p.action === 'set-default') {
      if (typeof p.deviceId !== 'string' || !p.deviceId) {
        return { ok: false, data: lastAudio };
      }
      req = { action: 'set-default', deviceId: p.deviceId };
    } else {
      return { ok: false, data: lastAudio };
    }

    const res = await workers.request('audio', req);
    if (!res || res.status !== 'ok') {
      logger.log('warn', `Audio command failed: ${p.action}`);
      return { ok: false, data: lastAudio };
    }

    // Volume and mute apply with one Core Audio call. Skip the device-list
    // echo so a slow response cannot drag the slider back to a stale value.
    if (p.action === 'set-volume' || p.action === 'set-mute') {
      const devices = lastAudio.devices.map((d) => {
        if (d.id !== req.deviceId) return d;
        if (p.action === 'set-volume') return { ...d, volume: req.volume };
        return { ...d, muted: Boolean(req.muted) };
      });
      lastAudio = { ...lastAudio, devices };
      audioCache.devices = devices;
      return { ok: true, data: lastAudio };
    }

    if (p.action === 'set-default') {
      refreshAudioDevices().catch(() => {});
      lastAudio = { ...lastAudio };
      sendToRenderer('audio', lastAudio);
      return { ok: true, data: lastAudio };
    }

    if (res.devices) {
      lastAudio = normalizeAudioPayload(res);
      audioCache.devices = lastAudio.devices;
      audioCache.defaultId = lastAudio.defaultId;
      audioCache.loaded = true;
      sendToRenderer('audio', lastAudio);
      return { ok: true, data: lastAudio };
    }

    logger.log('warn', `Audio command failed: ${p.action}`);
    return { ok: false, data: lastAudio };
  });

  ipcMain.handle('system:command', async (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    const allowed = ['wifi', 'bluetooth', 'dnd', 'nightlight'];
    if (!allowed.includes(p.target) || typeof p.enabled !== 'boolean') {
      return { ok: false, data: lastQuick };
    }

    const res = await workers.request('system', {
      action: 'set',
      target: p.target,
      enabled: p.enabled
    });

    if (res && res.status === 'settings') {
      if (p.target === 'nightlight') {
        shell.openExternal('ms-settings:display-nightlight').catch(() => {});
      }
      return { ok: true, openedSettings: true, data: lastQuick };
    }

    if (res && res.status === 'ok') {
      lastQuick = normalizeQuickPayload(res);
      sendToRenderer('system', lastQuick);
      return { ok: true, data: lastQuick };
    }

    logger.log('warn', `System command failed: ${p.target}`);
    return { ok: false, data: lastQuick };
  });

  ipcMain.on('app:open-logs', () => {
    shell.openPath(app.getPath('logs'));
  });

  ipcMain.handle('update:check', async () => {
    if (!updaterHandle) return { status: 'dev' };
    return updaterHandle.checkNow();
  });

  ipcMain.handle('update:install', () => {
    if (updaterHandle) updaterHandle.installNow();
    return { ok: true };
  });

  ipcMain.handle('app:version', () => {
    return app.getVersion();
  });

  ipcMain.handle('renderer:error', (_event, message) => {
    logger.log('error', `Renderer error: ${message}`);
    return { ok: true };
  });

  ipcMain.on('capture:data', (_event, data) => {
    if (Array.isArray(data)) sendToRenderer('visualizer:data', data);
  });
}

// -------------------- POLL SCHEDULING --------------------

function arm(name, fn, delayMs) {
  if (pollTimers[name]) {
    clearTimeout(pollTimers[name]);
    pollTimers[name] = null;
  }
  if (!isWindowVisible) return;
  pollTimers[name] = setTimeout(() => {
    pollTimers[name] = null;
    if (!isWindowVisible) return;
    Promise.resolve().then(fn).catch((err) => {
      logger.log('warn', `${name} poll failed: ${err.message}`);
    });
  }, delayMs);
}

function disarm(name) {
  if (pollTimers[name]) {
    clearTimeout(pollTimers[name]);
    pollTimers[name] = null;
  }
}

function reconfigurePolls() {
  if (!isWindowVisible) return;
  scheduleMedia(0);
  arm('stats', pollStats, 3000);

  if (isExpandedState) {
    arm('mic', pollMic, 3000);
  } else {
    disarm('mic');
  }

  if (isExpandedState && activeTab === 'volume') {
    scheduleAudioRefresh();
  } else {
    disarm('audio');
  }

  if (isExpandedState && activeTab === 'quick') {
    arm('system', pollSystem, 5000);
  } else {
    disarm('system');
  }
}

function startAllPolling() {
  if (isWindowVisible) return;
  isWindowVisible = true;

  refreshNetworkInterface().finally(() => {
    if (!isWindowVisible) return;
    pollStats();
  });
  pollBattery();
  pollBluetooth();
  pollMic();
  refreshWeather().catch((err) => {
    logger.log('warn', `Initial weather refresh failed: ${err.message}`);
  });
  arm('weather', refreshWeather, 15 * 60 * 1000);
  scheduleAudioRefresh();
  reconfigurePolls();
  if (!peakTimer) peakTimer = setInterval(pollPeak, 70);
}

function stopAllPolling() {
  isWindowVisible = false;
  if (audioCacheTimer) {
    clearTimeout(audioCacheTimer);
    audioCacheTimer = null;
  }
  Object.keys(pollTimers).forEach(disarm);
  mediaPolling = false;
  audioPolling = false;
  systemPolling = false;
  micPolling = false;
  mediaBackoffMs = 1000;
  if (peakTimer) {
    clearInterval(peakTimer);
    peakTimer = null;
  }
}

// -------------------- STATS / BATTERY / BLUETOOTH --------------------

function statsPayload() {
  return { ...lastStats, battery: lastBattery, bluetooth: lastBluetooth };
}

function hasStatsChanged(next) {
  const prev = lastSentStats;
  if (!prev) return true;
  if (Math.abs(next.cpu - prev.cpu) >= 1) return true;
  if (Math.abs(next.ram - prev.ram) >= 1) return true;
  if (Math.abs(next.net.down - prev.net.down) >= 1) return true;
  if (Math.abs(next.net.up - prev.net.up) >= 1) return true;
  if (next.offline !== prev.offline) return true;
  if (JSON.stringify(next.battery) !== JSON.stringify(prev.battery)) return true;
  if (JSON.stringify(next.bluetooth) !== JSON.stringify(prev.bluetooth)) return true;
  return false;
}

function sendStatsSnapshot() {
  const payload = statsPayload();
  if (hasStatsChanged(payload)) {
    lastSentStats = payload;
    sendToRenderer('stats', payload);
  }
}

async function refreshNetworkInterface() {
  try {
    const list = await si.networkInterfaces();
    const arr = Array.isArray(list) ? list : [list];
    const candidates = arr.filter((i) => i && i.iface && i.iface !== 'lo' && !i.internal);
    const chosen = candidates.find((i) => i.operstate === 'up') || candidates[0] || null;
    networkInterfaceName = chosen ? chosen.iface : null;
  } catch (err) {
    logger.log('warn', `Network interface lookup failed: ${err.message}`);
    networkInterfaceName = null;
  }
}

async function pollStats() {
  try {
    const tasks = [si.currentLoad(), si.mem()];
    if (networkInterfaceName) {
      tasks.push(si.networkStats(networkInterfaceName));
    }
    const [load, mem, netList] = await Promise.all(tasks);

    const cpu = typeof load.currentLoad === 'number' ? load.currentLoad : 0;
    const ram = (mem && mem.total > 0) ? (mem.active / mem.total) * 100 : 0;

    const net = Array.isArray(netList) ? netList[0] : netList;
    let down = 0;
    let up = 0;
    if (net) {
      down = Math.max(0, (net.rx_sec || 0) / 1024);
      up = Math.max(0, (net.tx_sec || 0) / 1024);
    }

    lastStats = {
      cpu: Math.round(cpu * 10) / 10,
      ram: Math.round(ram * 10) / 10,
      net: { down: Math.round(down * 10) / 10, up: Math.round(up * 10) / 10 },
      offline: false
    };
  } catch (err) {
    logger.log('warn', `Stats poll failed: ${err.message}`);
    lastStats = { ...lastStats, offline: true };
  }

  sendStatsSnapshot();
  arm('stats', pollStats, 3000);
}

async function pollBattery() {
  try {
    const b = await si.battery();
    lastBattery = {
      hasBattery: Boolean(b && b.hasBattery),
      percent: (b && typeof b.percent === 'number') ? Math.round(b.percent) : null,
      isCharging: Boolean(b && b.isCharging)
    };
  } catch (err) {
    logger.log('warn', `Battery poll failed: ${err.message}`);
  }
  sendStatsSnapshot();
  arm('battery', pollBattery, 30000);
}

async function pollBluetooth() {
  try {
    const devices = await si.bluetoothDevices();
    lastBluetooth = Array.isArray(devices)
      ? devices
          .filter((d) => d && (d.name || d.device))
          .map((d) => ({ name: String(d.name || d.device), connected: Boolean(d.connected) }))
      : [];
  } catch (err) {
    logger.log('warn', `Bluetooth poll failed: ${err.message}`);
    lastBluetooth = Array.isArray(lastBluetooth) ? lastBluetooth : [];
  }
  sendStatsSnapshot();
  arm('bluetooth', pollBluetooth, 30000);
}

// -------------------- WEATHER --------------------

async function fetchWeatherJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function mapWeatherCode(code, isDay) {
  const n = Number(code);
  const night = isDay === false;
  if (n === 0) return { label: 'Clear', icon: night ? 'clear-night' : 'clear' };
  if (n >= 1 && n <= 3) return { label: 'Partly cloudy', icon: night ? 'partly-cloudy-night' : 'partly-cloudy' };
  if (n >= 45 && n <= 48) return { label: 'Fog', icon: 'fog' };
  if (n >= 51 && n <= 67) return { label: 'Rain', icon: 'rain' };
  if (n >= 71 && n <= 77) return { label: 'Snow', icon: 'snow' };
  if (n >= 80 && n <= 82) return { label: 'Showers', icon: 'showers' };
  if (n >= 95 && n <= 99) return { label: 'Thunderstorm', icon: 'thunderstorm' };
  return { label: 'Unknown', icon: night ? 'clear-night' : 'unknown' };
}

async function searchWeatherCity(query) {
  const name = String(query || '').trim();
  if (!name) {
    return { ok: false, results: [], error: 'Enter a city name' };
  }
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5`;
  try {
    const data = await fetchWeatherJson(url);
    const raw = data && Array.isArray(data.results) ? data.results : [];
    const results = raw
      .map((item) => ({
        name: String((item && item.name) || ''),
        admin1: typeof (item && item.admin1) === 'string' ? item.admin1 : '',
        country: typeof (item && item.country) === 'string' ? item.country : '',
        latitude: finiteOrNull(item && item.latitude),
        longitude: finiteOrNull(item && item.longitude)
      }))
      .filter((item) => item.name && item.latitude !== null && item.longitude !== null)
      .slice(0, 5);
    if (results.length === 0) {
      return { ok: true, results: [], error: 'No match found' };
    }
    return { ok: true, results };
  } catch (err) {
    logger.log('warn', `City search failed: ${err.message}`);
    return { ok: false, results: [], error: 'Offline' };
  }
}

async function refreshWeather() {
  const s = settingsStore.get();
  const lat = s.latitude;
  const lon = s.longitude;
  const city = (s.city || '').trim();

  const hasCoords = typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon);
  if (!hasCoords) {
    lastWeather = {
      configured: false,
      city,
      tempC: null,
      feelsLikeC: null,
      humidity: null,
      windKmh: null,
      isDay: s.weatherIsDay !== false,
      label: '',
      icon: 'unknown',
      offline: false
    };
    sendToRenderer('weather', lastWeather);
    arm('weather', refreshWeather, 15 * 60 * 1000);
    return;
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code,apparent_temperature,relative_humidity_2m,wind_speed_10m,is_day`;

  try {
    const data = await fetchWeatherJson(url);
    const current = data && data.current ? data.current : null;
    const tempC = finiteOrNull(current && current.temperature_2m);
    const code = finiteOrNull(current && current.weather_code);
    const feelsLikeC = finiteOrNull(current && current.apparent_temperature);
    const humidity = finiteOrNull(current && current.relative_humidity_2m);
    const windKmh = finiteOrNull(current && current.wind_speed_10m);
    const isDay = typeof (current && current.is_day) === 'number'
      ? current.is_day === 1
      : s.weatherIsDay !== false;
    const mapped = mapWeatherCode(code, isDay);

    lastWeather = {
      configured: true,
      city,
      tempC: tempC !== null ? Math.round(tempC) : null,
      feelsLikeC: feelsLikeC !== null ? Math.round(feelsLikeC) : null,
      humidity: humidity !== null ? Math.round(humidity) : null,
      windKmh: windKmh !== null ? Math.round(windKmh) : null,
      isDay,
      label: mapped.label,
      icon: mapped.icon,
      offline: false
    };
  } catch (err) {
    logger.log('warn', `Weather fetch failed: ${err.message}`);
    lastWeather = {
      ...lastWeather,
      configured: true,
      city: city || lastWeather.city,
      isDay: typeof lastWeather.isDay === 'boolean' ? lastWeather.isDay : (s.weatherIsDay !== false),
      offline: true
    };
  }

  sendToRenderer('weather', lastWeather);
  arm('weather', refreshWeather, 15 * 60 * 1000);
}

// -------------------- MEDIA (WORKER) --------------------

function mediaSignature(m) {
  return JSON.stringify([
    m.status, m.title, m.artist, m.app, m.position, m.duration, m.isPlaying, m.thumb || ''
  ]);
}

function sendMediaToRenderer() {
  const sig = mediaSignature(lastMedia);
  if (sig !== lastMediaSig) {
    lastMediaSig = sig;
    sendToRenderer('media', lastMedia);
  }
}

function scheduleMedia(delayMs) {
  if (!isWindowVisible) return;
  const baseDelay = isExpandedState ? 1000 : 2000;
  arm('media', pollMedia, delayMs === undefined ? Math.max(baseDelay, mediaBackoffMs) : delayMs);
}

async function pollMedia() {
  if (mediaPolling) return;
  mediaPolling = true;
  try {
    const res = await workers.request('media', { action: 'status' });
    if (res && (res.status === 'ok' || res.status === 'none')) {
      lastMedia = res;
      mediaBackoffMs = 1000;
      sendMediaToRenderer();
      scheduleMedia();
    } else {
      lastMedia = { status: 'none' };
      sendMediaToRenderer();
      mediaBackoffMs = Math.min(mediaBackoffMs * 2, 30000);
      logger.log('warn', `Media worker failed. Backing off to ${mediaBackoffMs}ms.`);
      scheduleMedia();
    }
  } finally {
    mediaPolling = false;
  }
}

async function pollPeak() {
  if (!isWindowVisible) return;
  if (!(lastMedia && lastMedia.status === 'ok' && lastMedia.isPlaying)) return;
  try {
    const res = await workers.request('audio', { action: 'peak' });
    const level = res && typeof res.level === 'number' ? clamp(res.level, 0, 1) : 0;
    sendToRenderer('audio:level', { level, source: 'live' });
  } catch (err) {
    sendToRenderer('audio:level', { level: 0, source: 'live' });
  }
}

// -------------------- AUDIO / SYSTEM (WORKERS) --------------------

function normalizeAudioPayload(data) {
  const raw = Array.isArray(data.devices) ? data.devices : (data.devices ? [data.devices] : []);
  return {
    status: 'ok',
    defaultId: typeof data.defaultId === 'string' ? data.defaultId : null,
    devices: raw
      .filter((d) => d && typeof d.id === 'string' && d.id)
      .map((d) => ({
        id: d.id,
        name: String(d.name || 'Output device'),
        volume: Math.min(100, Math.max(0, Math.round(Number(d.volume) || 0))),
        muted: Boolean(d.muted),
        isDefault: Boolean(d.isDefault)
      }))
  };
}

function normalizeQuickPayload(data) {
  return {
    wifi: typeof data.wifi === 'boolean' ? data.wifi : null,
    bluetooth: typeof data.bluetooth === 'boolean' ? data.bluetooth : null,
    dnd: Boolean(data.dnd),
    nightLight: typeof data.nightLight === 'boolean' ? data.nightLight : null
  };
}

function normalizeAudioDevices(res) {
  const list = Array.isArray(res.devices) ? res.devices : [];
  return {
    defaultId: typeof res.defaultId === 'string' ? res.defaultId : null,
    devices: list.map((d) => normalizeAudioPayload({ status: 'ok', defaultId: res.defaultId, devices: [d] }).devices[0])
  };
}

async function refreshAudioDevices() {
  try {
    const res = await workers.request('audio', { action: 'list' });
    if (res && res.status === 'ok') {
      const normalized = normalizeAudioDevices(res);
      audioCache = {
        loaded: true,
        defaultId: normalized.defaultId,
        devices: normalized.devices,
        updatedAt: Date.now()
      };
      lastAudio = { status: 'ok', defaultId: normalized.defaultId, devices: normalized.devices, loading: false };
      sendToRenderer('audio', lastAudio);
    } else {
      audioCache.loaded = true;
    }
  } catch (err) {
    logger.log('warn', `Audio refresh failed: ${err.message}`);
  }
}

function scheduleAudioRefresh() {
  if (audioCacheTimer) clearTimeout(audioCacheTimer);
  audioCacheTimer = setTimeout(() => {
    audioCacheTimer = null;
    refreshAudioDevices().catch(() => {});
    scheduleAudioRefresh();
  }, 30000);
}

async function pollAudio() {
  if (audioPolling) return lastAudio;
  audioPolling = true;
  try {
    if (!audioCache.loaded) {
      await refreshAudioDevices();
    }
    lastAudio = { status: 'ok', defaultId: audioCache.defaultId, devices: audioCache.devices, loading: false };
    sendToRenderer('audio', lastAudio);
  } finally {
    audioPolling = false;
    scheduleAudioRefresh();
  }
}

async function pollMic() {
  if (micPolling) return lastMic;
  micPolling = true;
  try {
    const res = await workers.request('audio', { action: 'mic', command: 'get' });
    if (res && typeof res.status === 'string') {
      lastMic = normalizeMicPayload(res);
      sendToRenderer('mic', lastMic);
    }
  } catch (err) {
    logger.log('warn', `Mic poll failed: ${err.message}`);
  } finally {
    micPolling = false;
    if (isWindowVisible && isExpandedState) {
      arm('mic', pollMic, 3000);
    }
  }
}

async function pollSystem() {
  if (systemPolling) return lastQuick;
  systemPolling = true;
  try {
    const res = await workers.request('system', { action: 'status' });
    if (res && res.status === 'ok') {
      lastQuick = normalizeQuickPayload(res);
      sendToRenderer('system', lastQuick);
    }
  } finally {
    systemPolling = false;
    if (isWindowVisible && isExpandedState && activeTab === 'quick') {
      arm('system', pollSystem, 5000);
    }
  }
}

// -------------------- DISPLAY EVENTS --------------------

function setupDisplayEvents() {
  const handler = () => {
    ensureWindowOnScreen();
    refreshNetworkInterface().catch(() => {});
  };
  screen.on('display-metrics-changed', handler);
  screen.on('display-removed', handler);
  screen.on('display-added', handler);
}

// -------------------- APP LIFECYCLE --------------------

app.whenReady().then(() => {
  settingsStore.load();
  syncStartWithWindows();

  setupIpc();
  workers.startAll();
  createWindow();
  createTray();

  if (session.defaultSession && typeof session.defaultSession.setDisplayMediaRequestHandler === 'function') {
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }, (error, sources) => {
        if (error || !sources || sources.length === 0) {
          callback({ video: false, audio: 'loopback' });
          return;
        }
        callback({ video: sources[0], audio: 'loopback' });
      });
    });
    logger.log('INFO', 'Loopback handler registered: ' + typeof session.defaultSession.setDisplayMediaRequestHandler);
  }

  createCaptureWindow();
  setupDisplayEvents();

  if (app.isPackaged) {
    updaterHandle = initUpdater({
      onStatus: (status) => {
        if (status && status.status === 'ready') updateReady = true;
        sendToRenderer('update:status', status);
        if (tray) {
          if (status && status.status === 'downloading') {
            tray.setToolTip(`Island - Downloading ${status.percent || 0}%`);
          } else if (status && status.status === 'ready') {
            tray.setToolTip('Island - Update ready');
          } else {
            tray.setToolTip('Island');
          }
        }
        updateTrayMenu();
      },
      notify: (msg) => {
        try {
          if (Notification.isSupported()) {
            const n = new Notification({ title: 'Island', body: msg });
            n.show();
          }
        } catch (err) {
          logger.log('error', `Failed to show notification: ${err.message}`);
        }
      },
      logger,
      setTrayTooltip: (text) => { if (tray) tray.setToolTip(text); }
    });
  }

  const settings = settingsStore.get();
  registerHotkey(settings.hotkey);
  registerMicHotkey(settings.micHotkey);

  const startedHidden = process.argv.includes('--hidden');
  logger.log('info', `Island started. Packaged=${app.isPackaged} Hidden=${startedHidden}`);
}).catch((err) => {
  logger.log('error', `App failed to start: ${err && err.stack ? err.stack : err}`);
  app.quit();
});

app.on('will-quit', () => {
  stopAllPolling();
  workers.stopAll();
  try {
    globalShortcut.unregisterAll();
  } catch (_e) {
    // ignore
  }
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});

app.on('activate', () => {
  if (!mainWindow) {
    createWindow();
  } else {
    showWindow();
  }
});
