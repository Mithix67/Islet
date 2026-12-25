const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { log } = require('./logger');

const DEFAULTS = {
  pillX: null,
  pillY: null,
  lightsOn: true,
  startWithWindows: false,
  hoverToExpand: true,
  hotkey: 'Control+Alt+I',
  city: '',
  latitude: null,
  longitude: null,
  autoUpdate: true,
  visualizerStyle: 'scales',
  showAlbumArt: true,
  showCompactVisualizer: true,
  showExpandedVisualizer: true
};

let cached = null;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function load() {
  const filePath = getSettingsPath();
  let data = null;

  if (!fs.existsSync(filePath)) {
    cached = { ...DEFAULTS };
    return cached;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    data = JSON.parse(raw);
  } catch (err) {
    const corruptName = `settings.corrupt-${Date.now()}.json`;
    const corruptPath = path.join(app.getPath('userData'), corruptName);
    try {
      fs.renameSync(filePath, corruptPath);
      log('warn', `Settings file was corrupt. Renamed to ${corruptName}. Error: ${err.message}`);
    } catch (renameErr) {
      log('error', `Settings file was corrupt and could not be renamed: ${renameErr.message}`);
    }
    cached = { ...DEFAULTS };
    return cached;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    cached = { ...DEFAULTS };
    return cached;
  }

  // Merge loaded values over defaults so new keys appear automatically.
  cached = { ...DEFAULTS, ...data };
  return cached;
}

function save(obj) {
  const filePath = getSettingsPath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = filePath + '.tmp';
  const payload = JSON.stringify(obj, null, 2);
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, filePath);
  cached = { ...obj };
  return cached;
}

function get() {
  if (!cached) {
    return load();
  }
  return { ...cached };
}

function update(partial) {
  const current = get();
  const next = { ...current, ...(partial && typeof partial === 'object' ? partial : {}) };
  return save(next);
}

module.exports = {
  DEFAULTS,
  load,
  save,
  get,
  update,
  getSettingsPath
};
