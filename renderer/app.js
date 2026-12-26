(() => {
  'use strict';

  const api = window.island;
  const HISTORY_MAX = 60;

  function forwardRendererError(message) {
    try {
      if (api && api.reportError) api.reportError(message);
    } catch (_e) {
      // ignore
    }
  }

  window.addEventListener('error', (event) => {
    forwardRendererError(event.message || 'Unknown renderer error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    forwardRendererError(event.reason ? String(event.reason) : 'Unhandled rejection');
  });

  // -------------------- State --------------------
  const state = {
    expanded: false,
    openedByHover: false,
    activeTab: 'home',
    pinned: true,
    settings: {
      lightsOn: true,
      startWithWindows: false,
      hoverToExpand: true,
      hotkey: 'Control+Alt+I',
      micHotkey: 'Control+Alt+M',
      city: '',
      latitude: null,
      longitude: null,
      weatherUnit: 'C',
      weatherIsDay: true,
      clock24Hour: true,
      visualizerStyle: 'scales',
      borderGlow: true,
      showAlbumArt: true,
      showCompactVisualizer: true,
      showExpandedVisualizer: true,
      isPackaged: false,
      quickApps: [
        { label: 'Explorer', target: 'C:\\Windows\\explorer.exe' },
        { label: 'Browser', target: 'https://www.google.com' },
        { label: 'ChatGPT', target: 'https://chatgpt.com' },
        { label: 'VS Code', target: 'vscode://' },
        { label: 'Settings', target: 'ms-settings:' }
      ]
    },
    stats: { cpu: 0, ram: 0, net: { down: 0, up: 0 }, offline: false },
    battery: { hasBattery: false, percent: null, isCharging: false },
    bluetooth: [],
    weather: {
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
    },
    media: { status: 'none' },
    audio: { status: 'ok', defaultId: null, devices: [] },
    selectedAudioDevice: null,
    quick: { wifi: null, bluetooth: null, dnd: false, night: null },
    mic: { status: 'unavailable', muted: false, level: 0, name: '' }
  };

  // Fixed-size ring buffers for charts.
  function createRing(size) {
    return { data: new Array(size).fill(0), head: 0, count: 0, size };
  }
  function ringPush(ring, value) {
    ring.data[ring.head] = value;
    ring.head = (ring.head + 1) % ring.size;
    if (ring.count < ring.size) ring.count++;
  }
  function ringValues(ring) {
    const out = new Array(ring.count);
    const start = (ring.head - ring.count + ring.size) % ring.size;
    for (let i = 0; i < ring.count; i++) {
      out[i] = ring.data[(start + i) % ring.size];
    }
    return out;
  }

  const netDownRing = createRing(HISTORY_MAX);
  const netUpRing = createRing(HISTORY_MAX);
  const cpuRing = createRing(HISTORY_MAX);
  const ramRing = createRing(HISTORY_MAX);
  let chartTimer = null;

  // -------------------- DOM refs --------------------
  const island = document.getElementById('island');
  const compact = document.getElementById('compact');
  const clockText = document.getElementById('clockText');
  const compactMusicIcon = document.getElementById('compactMusicIcon');
  const compactBatteryText = document.getElementById('compactBatteryText');
  const batteryFillMini = document.getElementById('batteryFillMini');
  const stringLights = document.getElementById('stringLights');
  const panelHeader = document.getElementById('panelHeader');
  const batteryTop = document.getElementById('batteryTop');
  const batteryTopRing = document.getElementById('batteryTopRing');
  const batteryTopBolt = document.getElementById('batteryTopBolt');
  const batteryTopText = document.getElementById('batteryTopText');
  const pinBtn = document.getElementById('pinBtn');
  const gearBtn = document.getElementById('gearBtn');
  const powerBtn = document.getElementById('powerBtn');

  const heroArt = document.getElementById('heroArt');
  const heroMusicBtn = document.getElementById('heroMusicBtn');
  const weatherIcon = document.getElementById('weatherIcon');
  const weatherTemp = document.getElementById('weatherTemp');
  const weatherUnitBtn = document.getElementById('weatherUnitBtn');
  const weatherLabel = document.getElementById('weatherLabel');
  const weatherDetails = document.getElementById('weatherDetails');
  const weatherFeelsLike = document.getElementById('weatherFeelsLike');
  const weatherHumidity = document.getElementById('weatherHumidity');
  const weatherWind = document.getElementById('weatherWind');
  const weatherSetCityBtn = document.getElementById('weatherSetCityBtn');
  const weatherCity = document.getElementById('weatherCity');
  const weatherOffline = document.getElementById('weatherOffline');

  const batteryRing = document.getElementById('batteryRing');
  const batteryRingText = document.getElementById('batteryRingText');
  const batteryStatusText = document.getElementById('batteryStatusText');
  const batteryChargeText = document.getElementById('batteryChargeText');

  const btSummaryName = document.getElementById('btSummaryName');
  const btSummaryState = document.getElementById('btSummaryState');
  const btList = document.getElementById('btList');
  const btCount = document.getElementById('btCount');
  const moreOpenLogs = document.getElementById('moreOpenLogs');

  const outputDeviceCard = document.getElementById('outputDeviceCard');
  const outputRing = document.getElementById('outputRing');
  const outputRingText = document.getElementById('outputRingText');
  const outputDeviceName = document.getElementById('outputDeviceName');
  const homeCpuValue = document.getElementById('homeCpuValue');
  const homeRamValue = document.getElementById('homeRamValue');
  const homeCpuBar = document.getElementById('homeCpuBar');
  const homeRamBar = document.getElementById('homeRamBar');
  const shortcutQuickBtn = document.getElementById('shortcutQuickBtn');

  const netDown = document.getElementById('netDown');
  const netUp = document.getElementById('netUp');
  const netSparkDown = document.getElementById('netSparkDown');
  const netSparkUp = document.getElementById('netSparkUp');

  const musicTitle = document.getElementById('musicTitle');
  const musicArtist = document.getElementById('musicArtist');
  const musicApp = document.getElementById('musicApp');
  const musicElapsed = document.getElementById('musicElapsed');
  const musicDuration = document.getElementById('musicDuration');
  const musicProgressFill = document.getElementById('musicProgressFill');
  const musicDetailTitle = document.getElementById('musicDetailTitle');
  const musicSourceLabel = document.getElementById('musicSourceLabel');
  const btnPrev = document.getElementById('btnPrev');
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnNext = document.getElementById('btnNext');
  const iconPlay = document.getElementById('iconPlay');
  const iconPause = document.getElementById('iconPause');

  const volumeLayout = document.querySelector('.volume-layout');
  const volumeDeviceWrap = document.getElementById('volumeDeviceWrap');
  const volumeDevice = document.getElementById('volumeDevice');
  const volumeDeviceLabel = document.getElementById('volumeDeviceLabel');
  const volumeDeviceList = document.getElementById('volumeDeviceList');
  const volumeEmpty = document.getElementById('volumeEmpty');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumePercent = document.getElementById('volumePercent');
  const volumeDeviceInfo = document.getElementById('volumeDeviceInfo');
  const btnVolumeMute = document.getElementById('btnVolumeMute');
  const albumArtImg = document.getElementById('albumArtImg');
  const musicVisualizer = document.getElementById('musicVisualizer');
  const compactThumb = document.getElementById('compactThumb');
  const compactVisualizer = document.getElementById('compactVisualizer');
  const lyricBase = document.getElementById('lyricBase');
  const lyricFill = document.getElementById('lyricFill');
  const musicRight = document.getElementById('musicRight');
  const volumeIconOn = document.getElementById('volumeIconOn');
  const volumeIconOff = document.getElementById('volumeIconOff');

  const qsWifi = document.getElementById('qsWifi');
  const qsBt = document.getElementById('qsBt');
  const qsDnd = document.getElementById('qsDnd');
  const qsNight = document.getElementById('qsNight');
  const qsNote = document.getElementById('qsNote');

  const btnScreenshot = document.getElementById('btnScreenshot');
  const btnRecord = document.getElementById('btnRecord');
  const cameraFlash = document.getElementById('cameraFlash');
  const cameraStatus = document.getElementById('cameraStatus');
  const btnMicMute = document.getElementById('btnMicMute');
  const micIconOn = document.getElementById('micIconOn');
  const micIconOff = document.getElementById('micIconOff');
  const btnMicDevices = document.getElementById('btnMicDevices');
  const micDeviceList = document.getElementById('micDeviceList');
  const statusDot = document.querySelector('.status-dot');
  const bottomQuickBtn = document.getElementById('bottomQuickBtn');
  const quickAppsBar = document.getElementById('quickAppsBar');

  const cpuValue = document.getElementById('cpuValue');
  const ramValue = document.getElementById('ramValue');
  const cpuBar = document.getElementById('cpuBar');
  const ramBar = document.getElementById('ramBar');
  const cpuLine = document.getElementById('cpuLine');
  const ramLine = document.getElementById('ramLine');

  const setCity = document.getElementById('setCity');
  const btnCityFind = document.getElementById('btnCityFind');
  const cityResults = document.getElementById('cityResults');
  const citySearchHint = document.getElementById('citySearchHint');
  const setLat = document.getElementById('setLat');
  const setLon = document.getElementById('setLon');
  const setHover = document.getElementById('setHover');
  const setLights = document.getElementById('setLights');
  const setFahrenheit = document.getElementById('setFahrenheit');
  const setClock24Hour = document.getElementById('setClock24Hour');
  const setBorderGlow = document.getElementById('setBorderGlow');
  const setStartWin = document.getElementById('setStartWin');
  const setHotkey = document.getElementById('setHotkey');
  const setMicHotkey = document.getElementById('setMicHotkey');
  const startWinNote = document.getElementById('startWinNote');
  const btnSaveSettings = document.getElementById('btnSaveSettings');
  const btnOpenLogs = document.getElementById('btnOpenLogs');
  const settingsSaved = document.getElementById('settingsSaved');
  const quickAppTargets = document.getElementById('quickAppTargets');
  const btnSettingsPrev = document.getElementById('btnSettingsPrev');
  const btnSettingsNext = document.getElementById('btnSettingsNext');

  const tabButtons = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
  const tabPages = Array.from(document.querySelectorAll('.tab-page'));

  // -------------------- Utilities --------------------
  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function setText(el, value) {
    if (!el) return;
    const next = String(value);
    if (el.textContent !== next) el.textContent = next;
  }

  function setAttr(el, name, value) {
    if (!el) return;
    const next = String(value);
    if (el.getAttribute(name) !== next) el.setAttribute(name, next);
  }

  function setStyle(el, prop, value) {
    if (!el) return;
    if (el.style[prop] !== value) el.style[prop] = value;
  }

  function toggleClass(el, className, force) {
    if (!el || !el.classList) return;
    const has = el.classList.contains(className);
    if (force && !has) el.classList.add(className);
    if (!force && has) el.classList.remove(className);
  }

  function isTabVisible(tab) {
    return state.expanded && state.activeTab === tab;
  }

  function formatTime(date) {
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    if (state.settings && state.settings.clock24Hour === false) {
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      if (hours === 0) hours = 12;
      return `${hours}:${minutes} ${ampm}`;
    }
    return `${String(hours).padStart(2, '0')}:${minutes}`;
  }

  function formatClockSeconds(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function valuesToPath(values, width, height, maxValue) {
    if (values.length === 0) return '';
    const max = Math.max(maxValue, ...values, 1);
    const step = values.length > 1 ? (width / (values.length - 1)) : width;
    const parts = values.map((v, i) => {
      const x = values.length > 1 ? (i * step) : width;
      const y = height - (clamp(v, 0, max) / max) * (height - 2) - 1;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return parts.join(' ');
  }

  function colorForUsage(pct) {
    if (pct > 90) return '#f87171';
    if (pct >= 70) return '#fbbf24';
    return '#4ade80';
  }

  let clockTimer = null;
  let refreshTimer = null;
  let compactCycleTimer = null;

  function showCompactTime() {
    const center = document.querySelector('.compact-center');
    if (center) center.classList.remove('show-battery');
  }

  function showCompactBattery() {
    const center = document.querySelector('.compact-center');
    if (center) center.classList.add('show-battery');
  }

  function scheduleCompactCycle(showBattery) {
    if (compactCycleTimer) window.clearTimeout(compactCycleTimer);
    if (showBattery) {
      showCompactBattery();
      compactCycleTimer = window.setTimeout(() => scheduleCompactCycle(false), 3000);
    } else {
      showCompactTime();
      compactCycleTimer = window.setTimeout(() => scheduleCompactCycle(true), 5000);
    }
  }

  function startCompactCycle() {
    if (compactCycleTimer) return;
    scheduleCompactCycle(false);
  }

  function stopCompactCycle() {
    if (compactCycleTimer) {
      window.clearTimeout(compactCycleTimer);
      compactCycleTimer = null;
    }
  }
  let lastClockText = null;

  function updateClock(force) {
    const next = formatTime(new Date());
    if (force || next !== lastClockText) {
      lastClockText = next;
      setText(clockText, next);
    }
  }

  // -------------------- Expand/Collapse --------------------
  function setExpanded(expanded, opts) {
    const next = Boolean(expanded);
    const openedByHover = Boolean(opts && opts.openedByHover);

    if (next === state.expanded && openedByHover === state.openedByHover) {
      if (state.expanded) api.setInteractive(true);
      return;
    }

    state.expanded = next;
    state.openedByHover = next ? openedByHover : false;

    toggleClass(island, 'expanded', state.expanded);
    toggleClass(island, 'compact', !state.expanded);

    api.setExpanded(state.expanded);
    if (state.expanded) {
      api.setInteractive(true);
      closeDropdown();
      closeMicDropdown();
      renderActiveTab();
      renderMedia();
      runStaggerForActiveTab();
    } else {
      closeDropdown();
      closeMicDropdown();
      api.setInteractive(pointerInside);
      state.openedByHover = false;
    }
    syncVisualizerLoop();
  }

  function toggleExpanded() {
    setExpanded(!state.expanded, { openedByHover: false });
  }

  // -------------------- Tabs --------------------
  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function getActivePage() {
    return document.getElementById(`tab-${state.activeTab}`);
  }

  function runStaggerForActiveTab() {
    const page = getActivePage();
    if (!page) return;
    const items = Array.from(page.querySelectorAll('.stagger-item'));
    items.forEach((el) => el.classList.remove('show'));

    if (prefersReducedMotion()) {
      items.forEach((el) => el.classList.add('show'));
      return;
    }

    items.forEach((el, index) => {
      window.setTimeout(() => {
        if (state.expanded && getActivePage() === page) {
          el.classList.add('show');
        }
      }, index * 80);
    });
  }

  function renderActiveTab() {
    switch (state.activeTab) {
      case 'home':
        paintChartNumbers();
        paintChartPaths();
        renderOutputCard();
        break;
      case 'music':
        renderMedia();
        renderVisualizer();
        break;
      case 'volume':
        renderOutputCard();
        renderAudio();
        break;
      case 'quick':
        renderQuickSettings();
        break;
      case 'bluetooth':
        renderBluetooth();
        break;
      case 'performance':
        paintChartNumbers();
        paintChartPaths();
        break;
      case 'more':
        renderWeather();
        renderBattery();
        renderBluetooth();
        break;
      case 'settings':
        applySettingsToUi();
        break;
      default:
        break;
    }
  }

  function switchTab(tabName) {
    if (!tabName) return;
    state.activeTab = tabName;
    closeDropdown();
    closeMicDropdown();

    tabButtons.forEach((btn) => {
      const isActive = btn.dataset.tab === tabName;
      toggleClass(btn, 'active', isActive);
      setAttr(btn, 'aria-selected', isActive ? 'true' : 'false');
    });
    tabPages.forEach((page) => {
      toggleClass(page, 'active', page.id === `tab-${tabName}`);
    });
    toggleClass(gearBtn, 'active', tabName === 'settings');
    toggleClass(bottomQuickBtn, 'active', tabName === 'quick');

    api.setActiveTab(tabName);
    if (state.expanded) {
      try {
        renderActiveTab();
        runStaggerForActiveTab();
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        showTabError(message);
      }
    }
  }

  // -------------------- Weather --------------------
  function weatherIconSvg(icon, isDay) {
    const common = 'viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6"';
    switch (icon) {
      case 'clear':
        return `<svg ${common}><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/></svg>`;
      case 'clear-night':
        return `<svg ${common}><path d="M20 14.2A8 8 0 0 1 9.8 4 8.5 8.5 0 1 0 20 14.2z"/></svg>`;
      case 'partly-cloudy':
        return `<svg ${common}><path d="M7 18h10a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 7 18z"/><path d="M9 7a3 3 0 0 1 5.2 1.2"/></svg>`;
      case 'partly-cloudy-night':
        return `<svg ${common}><path d="M16 9.2A5 5 0 0 1 10.4 4a5.3 5.3 0 1 0 6.3 6.2"/><path d="M7 19h10a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 7 19z"/></svg>`;
      case 'fog':
        return `<svg ${common}><path d="M4 8h16M3 12h18M5 16h14"/></svg>`;
      case 'rain':
        return `<svg ${common}><path d="M7 15h9a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 7 15z"/><path d="M9 18l-1 2M13 18l-1 2M17 18l-1 2"/></svg>`;
      case 'snow':
        return `<svg ${common}><path d="M12 3v18M5 7l14 10M19 7 5 17M4 12h16"/></svg>`;
      case 'showers':
        return `<svg ${common}><path d="M7 14h9a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 7 14z"/><path d="M9 17l-1 3M13 17l-1 3M17 17l-1 3"/></svg>`;
      case 'thunderstorm':
        return `<svg ${common}><path d="M7 14h9a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.7-1A3.5 3.5 0 0 0 7 14z"/><path d="M13 14l-2 4h3l-2 4"/></svg>`;
      default:
        return isDay === false
          ? `<svg ${common}><path d="M20 14.2A8 8 0 0 1 9.8 4 8.5 8.5 0 1 0 20 14.2z"/></svg>`
          : `<svg ${common}><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/></svg>`;
    }
  }

  function formatTemp(tempC, unit) {
    if (tempC === null || tempC === undefined || !Number.isFinite(Number(tempC))) return '--';
    const c = Number(tempC);
    const value = unit === 'F' ? Math.round(c * 9 / 5 + 32) : Math.round(c);
    return `${value}°${unit === 'F' ? 'F' : 'C'}`;
  }

  function renderWeather() {
    if (!isTabVisible('more')) return;
    const w = state.weather || {};
    const s = state.settings || {};
    const unit = s.weatherUnit === 'F' ? 'F' : 'C';
    const city = ((w.city || s.city || '')).trim();

    setText(weatherUnitBtn, unit === 'F' ? '°F' : '°C');
    setAttr(weatherUnitBtn, 'title', unit === 'F' ? 'Switch to Celsius' : 'Switch to Fahrenheit');

    if (!city) {
      weatherIcon.innerHTML = weatherIconSvg('unknown', true);
      setText(weatherTemp, '--');
      weatherLabel.hidden = true;
      weatherDetails.hidden = true;
      toggleClass(weatherSetCityBtn, 'show', true);
      setText(weatherCity, '');
      toggleClass(weatherOffline, 'show', false);
      return;
    }

    weatherLabel.hidden = false;
    toggleClass(weatherSetCityBtn, 'show', false);
    const hasReading = Boolean(w.configured && w.tempC !== null && w.tempC !== undefined && Number.isFinite(Number(w.tempC)));
    const isDay = typeof w.isDay === 'boolean' ? w.isDay : (s.weatherIsDay !== false);
    let icon = hasReading ? (w.icon || 'unknown') : 'unknown';
    if (!isDay && (icon === 'clear' || icon === 'unknown')) icon = 'clear-night';
    else if (!isDay && icon === 'partly-cloudy') icon = 'partly-cloudy-night';

    weatherIcon.innerHTML = weatherIconSvg(icon, isDay);
    setText(weatherTemp, hasReading ? formatTemp(w.tempC, unit) : '--');
    setText(weatherLabel, hasReading ? (w.label || 'Weather') : '');
    weatherDetails.hidden = !hasReading;
    if (hasReading) {
      setText(weatherFeelsLike, formatTemp(w.feelsLikeC, unit));
      setText(weatherHumidity, w.humidity === null || w.humidity === undefined ? '--' : `${Math.round(Number(w.humidity))}%`);
      setText(weatherWind, w.windKmh === null || w.windKmh === undefined ? '--' : `${Math.round(Number(w.windKmh))} km/h`);
    }
    setText(weatherCity, city);
    toggleClass(weatherOffline, 'show', Boolean(w.offline));
  }

  function showCityResults(message) {
    cityResults.innerHTML = '';
    if (message) {
      const empty = document.createElement('div');
      empty.className = 'city-result-empty';
      empty.textContent = message;
      cityResults.appendChild(empty);
    }
    cityResults.hidden = false;
    if (citySearchHint) citySearchHint.hidden = true;
  }

  async function searchWeatherCity() {
    const query = setCity.value.trim();
    if (!query) {
      showCityResults('Enter a city name');
      return;
    }
    showCityResults('Searching...');
    try {
      const res = await api.searchCity(query);
      const results = res && Array.isArray(res.results) ? res.results : [];
      if (results.length === 0) {
        showCityResults((res && res.error) || 'No match found');
        return;
      }
      cityResults.innerHTML = '';
      cityResults.hidden = false;
      if (citySearchHint) citySearchHint.hidden = true;
      results.slice(0, 5).forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'city-result-btn';
        btn.title = [item.name, item.admin1, item.country].filter(Boolean).join(', ');

        const name = document.createElement('span');
        name.className = 'city-name';
        name.textContent = item.name || 'Unknown';
        const region = document.createElement('span');
        region.className = 'city-region';
        region.textContent = item.admin1 || '';
        const country = document.createElement('span');
        country.className = 'city-country';
        country.textContent = item.country || '';

        btn.appendChild(name);
        btn.appendChild(region);
        btn.appendChild(country);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          chooseCityResult(item);
        });
        cityResults.appendChild(btn);
      });
    } catch (err) {
      console.error('City search failed:', err);
      showCityResults('Offline');
    }
  }

  async function chooseCityResult(item) {
    const partial = {
      city: String(item.name || ''),
      latitude: Number(item.latitude),
      longitude: Number(item.longitude)
    };
    setTextValue(setCity, partial.city);
    setTextValue(setLat, String(partial.latitude));
    setTextValue(setLon, String(partial.longitude));
    cityResults.hidden = true;
    if (citySearchHint) citySearchHint.hidden = false;
    try {
      const next = await api.setSettings(partial);
      if (next && typeof next === 'object') {
        state.settings = { ...state.settings, ...next };
        applySettingsToUi();
        renderWeather();
        showSavedIndicator();
      }
    } catch (err) {
      console.error('Failed to save city:', err);
    }
  }

  // -------------------- Battery --------------------
  function renderBattery() {
    const b = state.battery;
    const has = b.hasBattery && typeof b.percent === 'number';
    const pct = has ? clamp(Math.round(b.percent), 0, 100) : null;

    setText(compactBatteryText, has ? `${pct}%` : '--%');
    const fillWidth = has ? Math.max(1.5, (14 * pct) / 100) : 10;
    setAttr(batteryFillMini, 'width', fillWidth.toFixed(1));
    setAttr(batteryFillMini, 'fill', has ? (pct <= 20 ? '#f87171' : 'currentColor') : 'currentColor');

    setAttr(batteryTopRing, 'stroke-dasharray', has ? `${pct}, 100` : '0, 100');
    setStyle(batteryTopRing, 'stroke', !has ? '#4ade80' : (pct <= 20 ? '#f87171' : (pct <= 40 ? '#fbbf24' : '#4ade80')));
    setText(batteryTopText, has ? `${pct}%` : '--%');
    setStyle(batteryTopBolt, 'display', has && b.isCharging ? 'block' : 'none');
    setAttr(batteryTop, 'title', has ? (b.isCharging ? `Battery ${pct}% · Charging` : `Battery ${pct}%`) : 'Battery unavailable');

    if (!isTabVisible('more')) return;

    if (has) {
      setAttr(batteryRing, 'stroke-dasharray', `${pct}, 100`);
      let color = '#4ade80';
      if (pct <= 20) color = '#f87171';
      else if (pct <= 40) color = '#fbbf24';
      setStyle(batteryRing, 'stroke', color);
      setText(batteryRingText, `${pct}%`);
      setText(batteryStatusText, b.isCharging ? 'Charging' : (pct >= 95 ? 'Full' : 'On battery'));
      setText(batteryChargeText, b.isCharging ? 'Power connected' : 'Power not connected');
    } else {
      setAttr(batteryRing, 'stroke-dasharray', '0, 100');
      setStyle(batteryRing, 'stroke', '#4ade80');
      setText(batteryRingText, '--');
      setText(batteryStatusText, 'No battery');
      setText(batteryChargeText, 'Desktop power');
    }
  }

  // -------------------- Bluetooth --------------------
  function renderBluetooth() {
    if (!isTabVisible('more') && !isTabVisible('bluetooth')) return;
    const devices = Array.isArray(state.bluetooth) ? state.bluetooth : [];
    const connected = devices.find((d) => d.connected);

    if (isTabVisible('more')) {
      if (connected) {
        setText(btSummaryName, connected.name);
        setText(btSummaryState, 'Connected');
      } else if (devices.length > 0) {
        setText(btSummaryName, devices[0].name);
        setText(btSummaryState, 'Paired');
      } else {
        setText(btSummaryName, 'No devices');
        setText(btSummaryState, 'Not connected');
      }
    }

    if (!isTabVisible('bluetooth')) return;
    setText(btCount, String(devices.length));

    const sig = devices.map((d) => `${d.name}|${d.connected ? '1' : '0'}`).join('||');
    if (btList.dataset.sig === sig) return;
    btList.dataset.sig = sig;

    btList.innerHTML = '';
    if (devices.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bt-empty';
      empty.textContent = 'No Bluetooth devices found.';
      btList.appendChild(empty);
      return;
    }

    devices.slice(0, 3).forEach((d) => {
      const item = document.createElement('div');
      item.className = 'bt-item';

      const name = document.createElement('div');
      name.className = 'bt-item-name';
      name.textContent = d.name;

      const st = document.createElement('div');
      st.className = 'bt-item-state' + (d.connected ? ' connected' : '');
      st.textContent = d.connected ? 'Connected' : 'Paired';

      item.appendChild(name);
      item.appendChild(st);
      btList.appendChild(item);
    });
  }

  // -------------------- Stats / charts --------------------
  // One sample per second into fixed 60-value rings.
  function sampleCharts() {
    const s = state.stats;
    ringPush(netDownRing, Number(s.net && s.net.down) || 0);
    ringPush(netUpRing, Number(s.net && s.net.up) || 0);
    ringPush(cpuRing, clamp(Number(s.cpu) || 0, 0, 100));
    ringPush(ramRing, clamp(Number(s.ram) || 0, 0, 100));
  }

  function paintChartNumbers() {
    const s = state.stats;
    const down = Number(s.net && s.net.down) || 0;
    const up = Number(s.net && s.net.up) || 0;
    const cpu = clamp(Number(s.cpu) || 0, 0, 100);
    const ram = clamp(Number(s.ram) || 0, 0, 100);

    if (isTabVisible('home')) {
      setText(netDown, `${down.toFixed(1)} KB/s`);
      setText(netUp, `${up.toFixed(1)} KB/s`);
    }

    setText(homeCpuValue, `${Math.round(cpu)}%`);
    setText(homeRamValue, `${Math.round(ram)}%`);
    setStyle(homeCpuBar, 'transform', `scaleX(${(cpu / 100).toFixed(3)})`);
    setStyle(homeRamBar, 'transform', `scaleX(${(ram / 100).toFixed(3)})`);
    setStyle(homeCpuBar, 'backgroundColor', colorForUsage(cpu));
    setStyle(homeRamBar, 'backgroundColor', colorForUsage(ram));

    if (isTabVisible('performance')) {
      setText(cpuValue, `${Math.round(cpu)}%`);
      setText(ramValue, `${Math.round(ram)}%`);
      setStyle(cpuBar, 'transform', `scaleX(${(cpu / 100).toFixed(3)})`);
      setStyle(ramBar, 'transform', `scaleX(${(ram / 100).toFixed(3)})`);
      setStyle(cpuBar, 'backgroundColor', colorForUsage(cpu));
      setStyle(ramBar, 'backgroundColor', colorForUsage(ram));
    }
  }

  function paintChartPaths() {
    const showHome = isTabVisible('home');
    const showPerf = isTabVisible('performance');
    if (!showHome && !showPerf) return;

    if (showHome) {
      const downVals = ringValues(netDownRing);
      const upVals = ringValues(netUpRing);
      const netMax = Math.max(10, ...downVals, ...upVals);
      setAttr(netSparkDown, 'd', valuesToPath(downVals, 120, 40, netMax));
      setAttr(netSparkUp, 'd', valuesToPath(upVals, 120, 40, netMax));
    }

    if (showPerf) {
      const cpu = clamp(Number(state.stats.cpu) || 0, 0, 100);
      const ram = clamp(Number(state.stats.ram) || 0, 0, 100);
      setStyle(cpuLine, 'stroke', colorForUsage(cpu));
      setStyle(ramLine, 'stroke', colorForUsage(ram));
      setAttr(cpuLine, 'd', valuesToPath(ringValues(cpuRing), 240, 50, 100));
      setAttr(ramLine, 'd', valuesToPath(ringValues(ramRing), 240, 50, 100));
    }
  }

  function startChartTimer() {
    if (chartTimer) return;
    sampleCharts();
    paintChartPaths();
    chartTimer = window.setInterval(() => {
      sampleCharts();
      paintChartPaths();
    }, 1000);
  }

  function stopChartTimer() {
    if (!chartTimer) return;
    window.clearInterval(chartTimer);
    chartTimer = null;
  }

  // -------------------- Visualizer --------------------
  let visualizerRaf = null;
  let visualizerNodes = [];
  let liveBands = null;
  let levelSmoothed = 0;
  let levelSource = 'simulated';
  let lastGlowIntensity = 0;
  const GLOW_COLORS = {
    scales: '#7ea6ff',
    bars: '#4ade80',
    wave: '#fbbf24',
    dots: '#ffffff'
  };

  function hashString(str) {
    let h = 0;
    const s = String(str || 'island');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h;
  }

  function gradientCover(title) {
    const h = hashString(title);
    const hue = h % 360;
    const hue2 = (hue + 70) % 360;
    return `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${hue2} 70% 30%))`;
  }

  function applyGradientCover(title) {
    if (heroArt) heroArt.style.background = gradientCover(title || '');
    if (albumArtImg) albumArtImg.style.display = 'none';
  }

  function setAlbumArt(m, hasTrack) {
    if (!albumArtImg) return;
    const s = state.settings || {};
    if (!hasTrack) {
      applyGradientCover('');
      return;
    }
    if (s.showAlbumArt === false || !m.thumb) {
      applyGradientCover(m.title || m.artist || '');
      return;
    }
    albumArtImg.src = m.thumb;
    albumArtImg.style.display = 'block';
  }

  function buildVisualizer(style) {
    if (!musicVisualizer) return;
    musicVisualizer.innerHTML = '';
    visualizerNodes = [];
    if (style === 'off') return;
    if (style === 'scales') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'vis');
      svg.setAttribute('viewBox', '0 0 100 60');
      for (let c = 0; c < 10; c++) {
        for (let r = 0; r < 6; r++) {
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', String(c * 10 + 5));
          circle.setAttribute('cy', String(r * 10 + 5));
          circle.setAttribute('r', '3');
          circle.setAttribute('class', 'vis-circle');
          svg.appendChild(circle);
          visualizerNodes.push({ type: 'circle', el: circle, col: c, row: r });
        }
      }
      musicVisualizer.appendChild(svg);
    } else if (style === 'bars') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'vis');
      svg.setAttribute('viewBox', '0 0 100 60');
      for (let i = 0; i < 24; i++) {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', String(i * 4 + 1));
        rect.setAttribute('y', '0');
        rect.setAttribute('width', '3');
        rect.setAttribute('height', '4');
        rect.setAttribute('class', 'vis-bar');
        svg.appendChild(rect);
        visualizerNodes.push({ type: 'bar', el: rect, i });
      }
      musicVisualizer.appendChild(svg);
    } else if (style === 'wave') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'vis');
      svg.setAttribute('viewBox', '0 0 100 60');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', 'vis-wave');
      path.setAttribute('d', 'M0 30 L100 30');
      svg.appendChild(path);
      visualizerNodes.push({ type: 'wave', el: path });
      musicVisualizer.appendChild(svg);
    } else if (style === 'dots') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'vis');
      svg.setAttribute('viewBox', '0 0 100 60');
      for (let i = 0; i < 20; i++) {
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', String(i * 5 + 3));
        circle.setAttribute('cy', '30');
        circle.setAttribute('r', '2.5');
        circle.setAttribute('class', 'vis-dot');
        svg.appendChild(circle);
        visualizerNodes.push({ type: 'dot', el: circle, i });
      }
      musicVisualizer.appendChild(svg);
    }
  }

  function updateBorderGlow(level, playing) {
    if (!island) return;
    const s = state.settings || {};
    const style = s.visualizerStyle || 'scales';
    const active = Boolean(playing) && s.borderGlow !== false && style !== 'off';
    const color = GLOW_COLORS[style] || GLOW_COLORS.scales;
    const intensity = active ? clamp(0.35 + level * 0.65, 0.35, 1) : 0;
    if (island.style.getPropertyValue('--glow-color') !== color) {
      island.style.setProperty('--glow-color', color);
    }
    if (intensity !== lastGlowIntensity) {
      lastGlowIntensity = intensity;
      island.style.setProperty('--glow-intensity', intensity.toFixed(3));
    }
    toggleClass(compact, 'glow-off', !active);
  }

  function animateCompactVisualizer(t, amp) {
    if (!compactVisualizer || compactVisualizer.children.length === 0) return 0;
    const bars = compactVisualizer.children;
    let total = 0;
    for (let i = 0; i < bars.length; i++) {
      const wave = Math.max(0, Math.sin(t * 3 + i * 0.6));
      total += wave;
      bars[i].style.height = `${Math.round((3 + wave * 13) * amp + 2)}px`;
    }
    return total / bars.length;
  }

  function animateVisualizer(now) {
    const playing = Boolean(state.media && state.media.status === 'ok' && state.media.isPlaying);
    const t = now / 1000;
    const amp = playing ? 1 : 0.08;
    const live = Array.isArray(liveBands) && liveBands.length > 0;
    const levelLive = levelSource === 'live' ? levelSmoothed : 0;
    const bandAt = (i) => (live ? (liveBands[i % liveBands.length] || 0) : 0);
    for (const n of visualizerNodes) {
      if (n.type === 'circle') {
        const wave = levelLive > 0
          ? levelLive * (0.6 + 0.4 * Math.sin(t * 2 + n.col * 0.4 + n.row * 0.3))
          : (live ? bandAt(n.col * 10 + n.row) / 255 : Math.sin(t * 2 + n.col * 0.4 + n.row * 0.3));
        n.el.setAttribute('r', String((0.4 + Math.max(0, wave) * 0.8) * amp + 0.3));
        n.el.setAttribute('opacity', String(0.25 + Math.max(0, wave) * 0.75 * amp + 0.1));
      } else if (n.type === 'bar') {
        const wave = levelLive > 0
          ? levelLive * (0.5 + 0.5 * Math.sin(t * 3 + n.i * 0.5))
          : (live ? bandAt(n.i) / 255 : Math.sin(t * 3 + n.i * 0.5));
        const h = (0.2 + Math.max(0, wave) * 0.8) * amp * 50;
        n.el.setAttribute('height', String(Math.max(2, h)));
        n.el.setAttribute('y', String(60 - Math.max(2, h)));
      } else if (n.type === 'wave') {
        const avg = levelLive > 0 ? levelLive : (live ? liveBands.reduce((a, b) => a + b, 0) / (liveBands.length * 255) : 0);
        let d = '';
        for (let x = 0; x <= 100; x += 4) {
          const y = 30 + Math.sin((x / 100) * Math.PI * 4 + t * 3) * 12 * (0.2 + avg * 0.8) * amp;
          d += (x === 0 ? 'M' : 'L') + x + ' ' + y.toFixed(1) + ' ';
        }
        n.el.setAttribute('d', d);
      } else if (n.type === 'dot') {
        const wave = levelLive > 0
          ? levelLive * (0.7 + 0.3 * Math.sin(t * 4 + n.i * 0.6))
          : (live ? bandAt(n.i) / 255 : Math.sin(t * 4 + n.i * 0.6));
        n.el.setAttribute('opacity', String(0.2 + Math.max(0, wave) * 0.8 * amp + 0.1));
        n.el.setAttribute('r', String((0.4 + Math.max(0, wave) * 0.8) * amp + 1));
      }
    }
    if (compactVisualizer) {
      const bars = compactVisualizer.children;
      for (let i = 0; i < bars.length; i++) {
        const v = live ? bandAt(i) / 255 : Math.max(0, Math.sin(t * 3 + i * 0.7)) * amp;
        bars[i].style.height = `${4 + Math.max(0, v) * 24}px`;
      }
    }
    const level = animateCompactVisualizer(t, amp);
    updateBorderGlow(levelSource === 'live' ? levelSmoothed : 0, playing);
  }

  function startVisualizerLoop() {
    if (visualizerRaf) return;
    const loop = (now) => {
      animateVisualizer(now);
      visualizerRaf = requestAnimationFrame(loop);
    };
    visualizerRaf = requestAnimationFrame(loop);
  }

  function stopVisualizerLoop() {
    if (visualizerRaf) {
      cancelAnimationFrame(visualizerRaf);
      visualizerRaf = null;
    }
  }

  function syncVisualizerLoop() {
    const s = state.settings || {};
    const playing = Boolean(state.media && state.media.status === 'ok' && state.media.isPlaying);
    const style = s.visualizerStyle || 'scales';
    const expandedVis = isTabVisible('music');
    const compactVis = !state.expanded && playing && s.showCompactVisualizer !== false && style !== 'off';
    const glowActive = !state.expanded && playing && s.borderGlow !== false && style !== 'off';
    const wantLoop = !document.hidden && !island.classList.contains('window-hidden') &&
      (expandedVis || compactVis || glowActive);

    if (wantLoop) {
      startVisualizerLoop();
    } else {
      stopVisualizerLoop();
      updateBorderGlow(0, playing);
    }
  }

  function renderVisualizer() {
    const style = (state.settings && state.settings.visualizerStyle) || 'scales';
    if (isTabVisible('music')) buildVisualizer(style);
    else visualizerNodes = [];
    syncVisualizerLoop();
  }

  function showTabError(message) {
    setText(musicTitle, 'Music error');
    setText(musicArtist, String(message || 'Unknown error'));
    setText(musicApp, '');
    forwardRendererError(message);
  }

  function renderMedia() {
    try {
      renderMediaInner();
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      showTabError(message);
    }
  }

  function renderMediaInner() {
    const m = state.media || { status: 'none' };
    const playing = m.status === 'ok' && Boolean(m.isPlaying);
    const hasTrack = m.status === 'ok' && (m.title || m.artist);
    toggleClass(musicRight, 'is-empty', !hasTrack);

    setAlbumArt(m, hasTrack);
    toggleClass(compactMusicIcon, 'show', playing);

    const s = state.settings || {};
    if (compactThumb) {
      if (playing && s.showAlbumArt !== false && m.thumb) {
        compactThumb.src = m.thumb;
        compactThumb.classList.add('show');
      } else {
        compactThumb.classList.remove('show');
      }
    }
    if (compactVisualizer) {
      const want = playing && s.showCompactVisualizer !== false && s.visualizerStyle !== 'off';
      compactVisualizer.classList.toggle('show', Boolean(want));
      if (want && compactVisualizer.children.length === 0) {
        for (let i = 0; i < 6; i++) {
          const bar = document.createElement('i');
          bar.style.height = `${4 + (i % 3) * 4}px`;
          compactVisualizer.appendChild(bar);
        }
      }
    }

    try {
      renderVisualizer();
    } catch (err) {
      console.error('Visualizer failed:', err);
      if (musicVisualizer) musicVisualizer.textContent = '';
    }

    if (hasTrack) {
      setText(musicTitle, m.title || 'Unknown title');
      setText(musicArtist, m.artist || 'Unknown artist');
      setText(musicApp, m.app ? `· ${m.app}` : '');
      setText(musicDetailTitle, m.title || 'Unknown title');
      setText(musicSourceLabel, m.app ? `Source: ${m.app}` : 'Simulated visualizer');
    } else {
      setText(musicTitle, 'Nothing playing');
      setText(musicArtist, 'Play something on your PC');
      setText(musicApp, '');
      setText(musicDetailTitle, 'Nothing playing');
      setText(musicSourceLabel, 'Simulated visualizer');
    }

    const pos = Math.max(0, Number(m.position) || 0);
    const dur = Math.max(0, Number(m.duration) || 0);
    setText(musicElapsed, formatClockSeconds(pos));
    setText(musicDuration, formatClockSeconds(dur));

    const pct = dur > 0 ? clamp((pos / dur) * 100, 0, 100) : 0;
    setStyle(musicProgressFill, 'transform', `scaleX(${(pct / 100).toFixed(3)})`);

    if (hasTrack) {
      const lyric = m.lyrics || m.title || '';
      setText(lyricBase, lyric);
      setText(lyricFill, lyric);
      setStyle(lyricFill, 'width', `${pct.toFixed(1)}%`);
    } else {
      setText(lyricBase, '');
      setText(lyricFill, '');
      setStyle(lyricFill, 'width', '0%');
    }

    btnPrev.disabled = !hasTrack;
    btnPlayPause.disabled = !hasTrack;
    btnNext.disabled = !hasTrack;
    iconPlay.style.display = playing ? 'none' : 'block';
    iconPause.style.display = playing ? 'block' : 'none';
  }

  // -------------------- Volume --------------------
  // Local gesture wins while dragging/scrolling and for 800ms after, and
  // until the throttled write has been acknowledged.
  let volumeGesture = null;
  let pendingVolume = null;
  let volumeSendTimer = null;
  let lastVolumeSendAt = 0;
  let audioWrites = 0;
  let wheelAccum = 0;

  function rememberDeviceVolume(deviceId, volume, muted) {
    const stored = getAudioDevices().find((d) => d.id === deviceId);
    if (!stored) return;
    stored.volume = volume;
    stored.muted = Boolean(muted);
  }

  function gestureBlocks(deviceId) {
    if (!volumeGesture || volumeGesture.deviceId !== deviceId) return false;
    if (volumeGesture.dragging) return true;
    if (Date.now() < volumeGesture.until) return true;
    if (audioWrites > 0) return true;
    return false;
  }

  function holdGesture(device, volume, muted, dragging) {
    volumeGesture = {
      deviceId: device.id,
      volume,
      muted: Boolean(muted),
      dragging: Boolean(dragging),
      until: Date.now() + 800
    };
    rememberDeviceVolume(device.id, volume, muted);
  }

  function sendPendingVolume() {
    if (volumeSendTimer) {
      window.clearTimeout(volumeSendTimer);
      volumeSendTimer = null;
    }
    if (!pendingVolume) return;
    const p = pendingVolume;
    pendingVolume = null;
    lastVolumeSendAt = Date.now();
    audioWrites += 1;
    api.audioCommand({ action: 'set-volume', deviceId: p.deviceId, volume: p.volume })
      .catch((err) => console.error('Failed to set volume:', err))
      .finally(() => {
        audioWrites = Math.max(0, audioWrites - 1);
      });
  }

  function requestVolumeThrottled(pct) {
    const device = getSelectedAudioDevice();
    if (!device) return;
    pendingVolume = { deviceId: device.id, volume: pct };
    const elapsed = Date.now() - lastVolumeSendAt;
    if (elapsed >= 80) {
      sendPendingVolume();
    } else if (!volumeSendTimer) {
      volumeSendTimer = window.setTimeout(sendPendingVolume, 80 - elapsed);
    }
  }

  function getVisibleVolumeState(device) {
    if (device && volumeGesture && volumeGesture.deviceId === device.id && gestureBlocks(device.id)) {
      return { volume: volumeGesture.volume, muted: volumeGesture.muted };
    }
    return {
      volume: device ? clamp(Math.round(Number(device.volume) || 0), 0, 100) : 0,
      muted: Boolean(device && device.muted)
    };
  }

  function setVolumeImmediate(pct) {
    const device = getSelectedAudioDevice();
    if (!device) return;
    const value = clamp(Math.round(pct), 0, 100);
    const dragging = Boolean(volumeGesture && volumeGesture.dragging && volumeGesture.deviceId === device.id);
    const muted = (volumeGesture && volumeGesture.deviceId === device.id)
      ? volumeGesture.muted
      : Boolean(device.muted);
    volumeSlider.value = String(value);
    setText(volumePercent, muted ? 'Muted' : `${value}%`);
    holdGesture(device, value, muted, dragging);
    requestVolumeThrottled(value);
  }

  function getAudioDevices() {
    const devices = state.audio && Array.isArray(state.audio.devices) ? state.audio.devices : [];
    return devices.filter((d) => d && typeof d.id === 'string' && d.id);
  }

  function getSelectedAudioDevice() {
    const devices = getAudioDevices();
    if (devices.length === 0) return null;
    let selected = devices.find((d) => d.id === state.selectedAudioDevice);
    if (!selected && state.audio && state.audio.defaultId) {
      selected = devices.find((d) => d.id === state.audio.defaultId);
    }
    if (!selected) selected = devices.find((d) => d.isDefault) || devices[0];
    state.selectedAudioDevice = selected.id;
    return selected;
  }

  function renderOutputCard() {
    const selected = getSelectedAudioDevice();
    const visible = selected ? getVisibleVolumeState(selected) : { volume: 0, muted: false };
    const color = visible.muted ? '#f87171' : '#7ea6ff';
    setAttr(outputRing, 'stroke-dasharray', selected ? `${visible.volume}, 100` : '0, 100');
    setStyle(outputRing, 'stroke', color);
    setText(outputRingText, selected ? `${visible.volume}%` : '--%');
    setText(outputDeviceName, selected ? selected.name : 'No output device');
    setAttr(outputDeviceCard, 'title', selected
      ? `${selected.name} · ${visible.volume}%${visible.muted ? ' (muted)' : ''} · Scroll to change device`
      : 'No output device');
  }

  function stepOutputDevice(dir) {
    const devices = getAudioDevices();
    if (devices.length === 0) return;
    const current = getSelectedAudioDevice();
    let index = devices.findIndex((d) => d.id === (current && current.id));
    if (index < 0) index = 0;
    const next = (index + dir + devices.length) % devices.length;
    selectDevice(devices[next].id);
  }

  // -------------------- Custom output device dropdown --------------------
  let dropdownOpen = false;
  let dropdownIndex = 0;
  let dropdownSig = '';

  function closeDropdown() {
    dropdownOpen = false;
    volumeDeviceList.hidden = true;
    setAttr(volumeDevice, 'aria-expanded', 'false');
  }

  function highlightDropdownOption() {
    const opts = Array.from(volumeDeviceList.querySelectorAll('.device-option'));
    opts.forEach((el, i) => toggleClass(el, 'active', i === dropdownIndex));
    if (opts[dropdownIndex]) opts[dropdownIndex].scrollIntoView({ block: 'nearest' });
  }

  function renderDropdownList(selected) {
    const devices = getAudioDevices().slice(0, 3);
    const sig = devices.map((d) => `${d.id}|${d.name}|${d.volume}|${d.muted ? 1 : 0}|${d.isDefault ? 1 : 0}`).join('||');
    if (dropdownSig !== sig) {
      dropdownSig = sig;
      volumeDeviceList.innerHTML = '';
      devices.forEach((d, index) => {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'device-option';
        opt.setAttribute('role', 'option');
        opt.dataset.index = String(index);
        opt.dataset.id = d.id;
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          selectDevice(d.id);
        });

        if (d.isDefault) {
          const dot = document.createElement('span');
          dot.className = 'device-dot';
          dot.title = 'System default';
          opt.appendChild(dot);
        }

        const name = document.createElement('span');
        name.className = 'device-option-name';
        name.textContent = d.name;
        opt.appendChild(name);

        const meta = document.createElement('span');
        meta.className = 'device-option-meta';
        meta.textContent = d.muted ? 'muted' : `${d.volume}%`;
        opt.appendChild(meta);

        volumeDeviceList.appendChild(opt);
      });
    }

    const opts = Array.from(volumeDeviceList.querySelectorAll('.device-option'));
    opts.forEach((el) => {
      setAttr(el, 'aria-selected', el.dataset.id === (selected && selected.id) ? 'true' : 'false');
    });

    const top = volumeDeviceWrap.offsetTop + volumeDeviceWrap.offsetHeight + 4;
    const maxHeight = Math.max(60, volumeLayout.clientHeight - top - 4);
    setStyle(volumeDeviceList, 'top', `${top}px`);
    setStyle(volumeDeviceList, 'maxHeight', `${maxHeight}px`);
  }

  function openDropdown() {
    const devices = getAudioDevices();
    if (devices.length === 0) return;
    const selected = getSelectedAudioDevice();
    dropdownOpen = true;
    renderDropdownList(selected);
    volumeDeviceList.hidden = false;
    setAttr(volumeDevice, 'aria-expanded', 'true');
    dropdownIndex = Math.max(0, devices.findIndex((d) => d.id === (selected && selected.id)));
    highlightDropdownOption();
  }

  function selectDevice(id) {
    closeDropdown();
    if (!id || state.selectedAudioDevice === id) return;
    sendPendingVolume();
    state.selectedAudioDevice = id;
    volumeGesture = null;
    renderOutputCard();
    renderAudio();
    api.audioCommand({ action: 'set-default', deviceId: id })
      .catch((err) => console.error('Failed to set default output:', err));
  }

  function handleDropdownKeys(e) {
    const devices = getAudioDevices();
    if (devices.length === 0) return;

    if (e.key === 'Escape' && dropdownOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeDropdown();
      return true;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!dropdownOpen) {
        openDropdown();
        return true;
      }
      if (e.key === 'ArrowDown') {
        dropdownIndex = (dropdownIndex + 1) % devices.length;
        highlightDropdownOption();
      } else if (e.key === 'ArrowUp') {
        dropdownIndex = (dropdownIndex - 1 + devices.length) % devices.length;
        highlightDropdownOption();
      } else {
        const opt = volumeDeviceList.querySelectorAll('.device-option')[dropdownIndex];
        if (opt) selectDevice(opt.dataset.id);
      }
      return true;
    }
    return false;
  }

  function renderAudio() {
    renderOutputCard();
    if (!isTabVisible('volume')) return;
    const devices = getAudioDevices();
    const hasDevices = devices.length > 0;
    const selected = getSelectedAudioDevice();

    toggleClass(volumeEmpty, 'show', !hasDevices);
    volumeDevice.disabled = !hasDevices;
    volumeSlider.disabled = !hasDevices || !selected;
    btnVolumeMute.disabled = !hasDevices || !selected;

    const visible = selected ? getVisibleVolumeState(selected) : null;

    if (selected && visible) {
      setText(volumeDeviceLabel, selected.name);
      const pct = visible.volume;
      const muted = visible.muted;
      volumeSlider.value = String(pct);
      setText(volumePercent, muted ? 'Muted' : `${pct}%`);
      toggleClass(btnVolumeMute, 'muted', muted);
      setAttr(btnVolumeMute, 'aria-pressed', muted ? 'true' : 'false');
      volumeIconOn.style.display = muted ? 'none' : 'block';
      volumeIconOff.style.display = muted ? 'block' : 'none';
      setText(volumeDeviceInfo, muted
        ? 'Selected output is muted'
        : `${selected.name}${selected.isDefault ? ' · system default' : ''}`);
    } else {
      const loading = !state.audio || state.audio.loading !== false;
      setText(volumeDeviceLabel, hasDevices ? 'No output device' : (loading ? 'Loading devices...' : 'No output device'));
      volumeSlider.value = '0';
      setText(volumePercent, '--%');
      toggleClass(btnVolumeMute, 'muted', false);
      setAttr(btnVolumeMute, 'aria-pressed', 'false');
      volumeIconOn.style.display = 'block';
      volumeIconOff.style.display = 'none';
      setText(volumeDeviceInfo, '');
    }

    if (dropdownOpen) renderDropdownList(selected);
  }

  // -------------------- Microphone --------------------
  let micDropdownOpen = false;

  function renderMic() {
    const m = state.mic || {};
    const available = m.status === 'ok';
    btnMicMute.disabled = !available;
    btnMicDevices.disabled = !available;
    toggleClass(btnMicMute, 'muted', Boolean(m.muted));
    setAttr(btnMicMute, 'aria-pressed', m.muted ? 'true' : 'false');
    setAttr(btnMicMute, 'aria-label', m.muted ? 'Unmute microphone' : 'Mute microphone');
    btnMicMute.title = available ? (m.muted ? `Unmute ${m.name || 'microphone'}` : `Mute ${m.name || 'microphone'}`) : 'Mic unavailable';
    btnMicDevices.title = available ? (m.name || 'Microphone devices') : 'Mic unavailable';
    setStyle(micIconOn, 'display', m.muted ? 'none' : 'block');
    setStyle(micIconOff, 'display', m.muted ? 'block' : 'none');
    toggleClass(statusDot, 'show', available && !muted);
  }

  function closeMicDropdown() {
    micDropdownOpen = false;
    micDeviceList.hidden = true;
    setAttr(btnMicDevices, 'aria-expanded', 'false');
  }

  function renderMicDeviceList(res) {
    const d = res && typeof res === 'object' ? res : {};
    const devices = Array.isArray(d.devices) ? d.devices : [];
    micDeviceList.innerHTML = '';

    if (devices.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mic-empty';
      empty.textContent = d.status === 'ok' ? 'No microphone devices' : 'Mic unavailable';
      micDeviceList.appendChild(empty);
      return;
    }

    devices.slice(0, 3).forEach((dev) => {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'mic-option';
      opt.setAttribute('role', 'option');
      opt.dataset.id = String(dev.id || '');
      opt.dataset.default = dev.isDefault ? 'true' : 'false';
      toggleClass(opt, 'active', Boolean(dev.isDefault));

      const name = document.createElement('span');
      name.className = 'mic-option-name';
      name.textContent = String(dev.name || 'Microphone');
      opt.appendChild(name);

      const meta = document.createElement('span');
      meta.className = 'mic-option-meta';
      meta.textContent = dev.muted ? 'muted' : `${Number(dev.volume) || 0}%`;
      opt.appendChild(meta);

      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMicDropdown();
        if (dev.isDefault) return;
        api.micCommand({ command: 'set-default', deviceId: dev.id })
          .catch((err) => console.error('Failed to set default mic:', err));
      });
      micDeviceList.appendChild(opt);
    });
  }

  function openMicDropdown() {
    if (!state.mic || state.mic.status !== 'ok') return;
    micDropdownOpen = true;
    micDeviceList.hidden = false;
    setAttr(btnMicDevices, 'aria-expanded', 'true');
    api.micCommand({ command: 'list' })
      .then((res) => {
        if (micDropdownOpen && res && res.ok && res.data) renderMicDeviceList(res.data);
      })
      .catch((err) => console.error('Failed to list microphones:', err));
  }

  async function toggleMicMute() {
    if (!state.mic || state.mic.status !== 'ok') return;
    const nextMuted = !state.mic.muted;
    state.mic = { ...state.mic, muted: nextMuted };
    renderMic();
    try {
      const res = await api.micCommand({ command: 'set-mute', value: nextMuted });
      if (res && res.data) {
        state.mic = { ...state.mic, ...res.data };
        renderMic();
      }
    } catch (err) {
      console.error('Failed to set microphone mute:', err);
    }
  }

  // -------------------- Quick settings --------------------
  function renderQuickSettings() {
    if (!isTabVisible('quick')) return;
    const items = [
      { el: qsWifi, key: 'wifi' },
      { el: qsBt, key: 'bluetooth' },
      { el: qsDnd, key: 'dnd' },
      { el: qsNight, key: 'night', settingsOnly: true }
    ];
    items.forEach((item) => {
      const value = state.quick[item.key];
      const on = value === true;
      toggleClass(item.el, 'on', on);
      setAttr(item.el, 'aria-pressed', item.settingsOnly || value === null ? 'false' : on ? 'true' : 'false');
      const stateEl = item.el.querySelector('.qs-state');
      if (stateEl) {
        if (item.settingsOnly) setText(stateEl, value === true ? 'On' : 'Unavailable');
        else setText(stateEl, value === null ? 'Unavailable' : (on ? 'On' : 'Off'));
      }
    });
  }

  async function setQuick(target, enabled) {
    try {
      const res = await api.systemCommand({ target, enabled });
      if (res && res.openedSettings) {
        setText(qsNote, 'Night Light is controlled in Windows Settings.');
        return;
      }
      if (res && res.ok && res.data) {
        state.quick = {
          wifi: res.data.wifi,
          bluetooth: res.data.bluetooth,
          dnd: res.data.dnd,
          night: res.data.nightLight
        };
        setText(qsNote, 'Controls Windows directly.');
        renderQuickSettings();
      } else {
        setText(qsNote, 'Could not change this setting. Check Windows permissions.');
      }
    } catch (err) {
      console.error('Failed to change system setting:', err);
      setText(qsNote, 'Could not change this setting.');
    }
  }

  // -------------------- Camera (visual only) --------------------
  function flashCamera() {
    cameraFlash.classList.remove('flash');
    void cameraFlash.offsetWidth;
    cameraFlash.classList.add('flash');
  }

  function pressButton(btn) {
    btn.classList.add('pressed');
    window.setTimeout(() => btn.classList.remove('pressed'), 140);
  }

  // -------------------- Settings --------------------
  const QUICK_APP_ICONS = [
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 6h7l2 2h9v11H3z"/><path d="M3 10h18"/></svg>',
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>',
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3a9 9 0 1 0 9 9"/><path d="M12 7v5l3.5 2"/><path d="M16 3h5v5"/></svg>',
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1 1 0 0 0 .2 1.1l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1 1 0 0 0-1.1-.2 1 1 0 0 0-.6.9V20a2 2 0 0 1-4 0v-.1a1 1 0 0 0-.7-.9 1 1 0 0 0-1.1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1 1 0 0 0 .2-1.1 1 1 0 0 0-.9-.6H4a2 2 0 0 1 0-4h.1a1 1 0 0 0 .9-.7 1 1 0 0 0-.2-1.1l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1 1 0 0 0 1.1.2h.1a1 1 0 0 0 .6-.9V4a2 2 0 0 1 4 0v.1a1 1 0 0 0 .6.9 1 1 0 0 0 1.1-.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1 1 0 0 0-.2 1.1v.1a1 1 0 0 0 .9.6H20a2 2 0 0 1 0 4h-.1a1 1 0 0 0-.9.6z"/></svg>'
  ];
  let quickAppsDraft = [];
  let quickAppsSavedSig = '';
  let settingsPage = 1;

  function getQuickApps() {
    const apps = state.settings && Array.isArray(state.settings.quickApps) ? state.settings.quickApps : [];
    return apps.slice(0, 5);
  }

  function renderQuickAppsBar() {
    const apps = getQuickApps();
    quickAppsBar.innerHTML = '';
    apps.forEach((app, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-app-btn';
      btn.dataset.index = String(index);
      btn.title = app.target || app.label;
      btn.innerHTML = `${QUICK_APP_ICONS[index] || QUICK_APP_ICONS[4]}<span></span>`;
      const span = btn.querySelector('span');
      span.textContent = app.label || `App ${index + 1}`;
      quickAppsBar.appendChild(btn);
    });
  }

  function ensureQuickAppTargets() {
    const apps = getQuickApps();
    quickAppTargets.innerHTML = '';
    apps.forEach((app, index) => {
      const row = document.createElement('div');
      row.className = 'quick-target-row';

      const label = document.createElement('span');
      label.className = 'quick-target-label';
      label.textContent = app.label || `App ${index + 1}`;
      label.title = label.textContent;

      const input = document.createElement('input');
      input.className = 'settings-input';
      input.type = 'text';
      input.dataset.index = String(index);
      input.placeholder = 'File path or URL';
      input.autocomplete = 'off';
      input.value = app.target || '';
      input.addEventListener('input', () => {
        while (quickAppsDraft.length < apps.length) {
          const src = getQuickApps()[quickAppsDraft.length];
          quickAppsDraft.push({ label: src.label, target: src.target });
        }
        quickAppsDraft[index] = { label: apps[index].label, target: input.value.trim() };
      });

      row.appendChild(label);
      row.appendChild(input);
      quickAppTargets.appendChild(row);
    });
    quickAppsDraft = apps.map((item) => ({ label: item.label, target: item.target }));
    quickAppsSavedSig = JSON.stringify(apps.map((item) => item.target || ''));
  }

  function syncQuickAppTargets() {
    const apps = getQuickApps();
    const rows = quickAppTargets.querySelectorAll('.quick-target-row');
    if (rows.length !== apps.length) {
      ensureQuickAppTargets();
      return;
    }
    const sig = JSON.stringify(apps.map((item) => item.target || ''));
    if (sig === quickAppsSavedSig) return;
    quickAppsSavedSig = sig;
    apps.forEach((app, index) => {
      const input = rows[index].querySelector('input');
      if (input && document.activeElement !== input) input.value = app.target || '';
    });
    quickAppsDraft = apps.map((item) => ({ label: item.label, target: item.target }));
  }

  function setTextValue(input, value) {
    if (input.value !== value) input.value = value;
  }

  function updateStatusLine(status) {
    const el = document.getElementById('updateStatus');
    const btn = document.getElementById('btnRestartUpdate');
    if (!el) return;
    const s = status || {};
    if (s.status === 'ready') {
      el.textContent = 'Update ready' + (s.version ? ' (' + s.version + ')' : '');
      if (btn) btn.style.display = '';
    } else if (s.status === 'downloading') {
      el.textContent = 'Downloading ' + (s.percent || 0) + '%';
      if (btn) btn.style.display = 'none';
    } else if (s.status === 'available') {
      el.textContent = 'Update available' + (s.version ? ' (' + s.version + ')' : '');
      if (btn) btn.style.display = 'none';
    } else if (s.status === 'error') {
      el.textContent = 'Update error';
      if (btn) btn.style.display = 'none';
    } else {
      api.getVersion().then((v) => { el.textContent = 'Up to date (' + v + ')'; }).catch(() => { el.textContent = 'Up to date'; });
      if (btn) btn.style.display = 'none';
    }
  }

  function applySettingsToUi() {
    const s = state.settings;
    toggleClass(stringLights, 'hidden', !s.lightsOn);
    renderQuickAppsBar();
    if (!isTabVisible('settings')) return;

    const setVisualizer = document.getElementById('setVisualizer');
    const setAlbumArt = document.getElementById('setAlbumArt');
    const setCompactVisualizer = document.getElementById('setCompactVisualizer');
    const setBorderGlowLocal = document.getElementById('setBorderGlow');
    if (setVisualizer) setVisualizer.value = s.visualizerStyle || 'scales';
    if (setAlbumArt) setAlbumArt.checked = s.showAlbumArt !== false;
    if (setCompactVisualizer) setCompactVisualizer.checked = s.showCompactVisualizer !== false;
    if (setBorderGlowLocal) setBorderGlowLocal.checked = s.borderGlow !== false;
    if (setFahrenheit) setFahrenheit.checked = s.weatherUnit === 'F';
    if (setClock24Hour) setClock24Hour.checked = s.clock24Hour !== false;
    updateClock();
    syncVisualizerLoop();

    const page1 = document.getElementById('settingsPage1');
    const page2 = document.getElementById('settingsPage2');
    if (page1 && page2) {
      page1.classList.toggle('active', settingsPage === 1);
      page2.classList.toggle('active', settingsPage === 2);
      setText(document.getElementById('settingsPageLabel'), `${settingsPage} / 2`);
    }

    if (document.activeElement !== setCity) setTextValue(setCity, s.city || '');
    if (document.activeElement !== setLat) setTextValue(setLat, s.latitude === null || s.latitude === undefined ? '' : String(s.latitude));
    if (document.activeElement !== setLon) setTextValue(setLon, s.longitude === null || s.longitude === undefined ? '' : String(s.longitude));
    if (document.activeElement !== setHotkey) setTextValue(setHotkey, s.hotkey || 'Control+Alt+I');
    if (document.activeElement !== setMicHotkey) setTextValue(setMicHotkey, s.micHotkey || 'Control+Alt+M');

    setHover.checked = Boolean(s.hoverToExpand);
    setLights.checked = Boolean(s.lightsOn);

    const packaged = Boolean(s.isPackaged);
    setStartWin.checked = Boolean(s.startWithWindows);
    setStartWin.disabled = !packaged;
    startWinNote.style.display = packaged ? 'none' : 'inline';

    const setAutoUpdate = document.getElementById('setAutoUpdate');
    setAutoUpdate.checked = s.autoUpdate !== false;
    setAutoUpdate.disabled = !packaged;

    syncQuickAppTargets();

    api.getVersion().then((v) => {
      const footer = document.getElementById('settingsFooter');
      if (footer) footer.textContent = 'Island v' + v;
    }).catch(() => {});
  }

  function parseOptionalNumber(value) {
    const trimmed = String(value).trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }

  async function saveSettingsFromForm() {
    const setVisualizer = document.getElementById('setVisualizer');
    const setAlbumArt = document.getElementById('setAlbumArt');
    const setCompactVisualizer = document.getElementById('setCompactVisualizer');
    const setBorderGlowLocal = document.getElementById('setBorderGlow');
    const setAutoUpdate = document.getElementById('setAutoUpdate');
    const partial = {
      city: setCity.value.trim(),
      latitude: parseOptionalNumber(setLat.value),
      longitude: parseOptionalNumber(setLon.value),
      weatherUnit: setFahrenheit && setFahrenheit.checked ? 'F' : 'C',
      clock24Hour: setClock24Hour ? Boolean(setClock24Hour.checked) : true,
      hoverToExpand: Boolean(setHover.checked),
      lightsOn: Boolean(setLights.checked),
      hotkey: (setHotkey.value.trim() || 'Control+Alt+I'),
      micHotkey: (setMicHotkey.value.trim() || 'Control+Alt+M'),
      visualizerStyle: (setVisualizer.value || 'scales'),
      borderGlow: setBorderGlowLocal ? Boolean(setBorderGlowLocal.checked) : true,
      showAlbumArt: Boolean(setAlbumArt.checked),
      showCompactVisualizer: Boolean(setCompactVisualizer.checked),
      showExpandedVisualizer: state.settings.showExpandedVisualizer !== false,
      quickApps: quickAppsDraft.length ? quickAppsDraft.map((item) => ({ label: item.label, target: item.target })) : getQuickApps()
    };

    if (state.settings.isPackaged) {
      partial.startWithWindows = Boolean(setStartWin.checked);
      partial.autoUpdate = Boolean(setAutoUpdate.checked);
    }

    try {
      const next = await api.setSettings(partial);
      if (next && typeof next === 'object') {
        state.settings = { ...state.settings, ...next };
        applySettingsToUi();
        renderWeather();
        renderMedia();
        showSavedIndicator();
      }
    } catch (err) {
      console.error('Failed to save settings:', err);
    }
  }

  let savedTimer = null;
  function showSavedIndicator() {
    settingsSaved.classList.add('show');
    if (savedTimer) window.clearTimeout(savedTimer);
    savedTimer = window.setTimeout(() => {
      settingsSaved.classList.remove('show');
    }, 1500);
  }

  // -------------------- Hover / click / drag --------------------
  let hoverTimer = null;
  let pointerInside = false;

  function clearHoverTimer() {
    if (hoverTimer) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  }

  function onIslandPointerEnter() {
    pointerInside = true;
    api.setInteractive(true);
    clearHoverTimer();

    if (!state.expanded && state.settings.hoverToExpand) {
      hoverTimer = window.setTimeout(() => {
        if (pointerInside && !state.expanded && state.settings.hoverToExpand) {
          setExpanded(true, { openedByHover: true });
        }
      }, 300);
    }
  }

  function onIslandPointerLeave() {
    pointerInside = false;
    clearHoverTimer();

    if (state.expanded) {
      if (state.openedByHover) {
        setExpanded(false, { openedByHover: false });
      } else {
        api.setInteractive(false);
      }
    } else {
      api.setInteractive(false);
    }
  }

  const drag = {
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false
  };

  function onCompactPointerDown(e) {
    if (state.expanded) return;
    if (e.button !== 0) return;
    drag.active = true;
    drag.pointerId = e.pointerId;
    drag.startX = e.screenX;
    drag.startY = e.screenY;
    drag.lastX = e.screenX;
    drag.lastY = e.screenY;
    drag.moved = false;
    try { compact.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
  }

  function onCompactPointerMove(e) {
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    const dxTotal = e.screenX - drag.startX;
    const dyTotal = e.screenY - drag.startY;
    const dist = Math.sqrt(dxTotal * dxTotal + dyTotal * dyTotal);

    if (!drag.moved && dist > 4) drag.moved = true;

    if (drag.moved) {
      const dx = e.screenX - drag.lastX;
      const dy = e.screenY - drag.lastY;
      if (dx !== 0 || dy !== 0) api.moveBy(dx, dy);
      drag.lastX = e.screenX;
      drag.lastY = e.screenY;
    }
  }

  function onCompactPointerUp(e) {
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    const wasDrag = drag.moved;
    drag.active = false;
    drag.pointerId = null;

    try { compact.releasePointerCapture(e.pointerId); } catch (_e) { /* ignore */ }

    if (wasDrag) api.dragEnd();
    else setExpanded(true, { openedByHover: false });
  }

  function onCompactPointerCancel(e) {
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    if (drag.moved) api.dragEnd();
    drag.active = false;
    drag.pointerId = null;
    drag.moved = false;
  }

  // -------------------- IPC wiring --------------------
  function wireIpc() {
    api.onStats((payload) => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.battery) {
        state.battery = { ...state.battery, ...payload.battery };
        renderBattery();
      }
      if (Array.isArray(payload.bluetooth)) {
        state.bluetooth = payload.bluetooth;
        renderBluetooth();
      }

      state.stats = {
        cpu: typeof payload.cpu === 'number' ? payload.cpu : state.stats.cpu,
        ram: typeof payload.ram === 'number' ? payload.ram : state.stats.ram,
        net: payload.net && typeof payload.net === 'object' ? {
          down: typeof payload.net.down === 'number' ? payload.net.down : state.stats.net.down,
          up: typeof payload.net.up === 'number' ? payload.net.up : state.stats.net.up
        } : state.stats.net,
        offline: Boolean(payload.offline)
      };
      paintChartNumbers();
    });

    api.onMedia((payload) => {
      if (!payload || typeof payload !== 'object') return;
      state.media = payload;
      renderMedia();
    });

    api.onVisualizerData((data) => {
      if (!Array.isArray(data)) return;
      liveBands = data;
      const src = document.getElementById('visualizerSource');
      const src2 = document.getElementById('visualizerSource2');
      if (src) src.textContent = 'Live audio';
      if (src2) src2.textContent = 'Live audio';
    });

    api.onAudioLevel((payload) => {
      if (!payload || typeof payload !== 'object') return;
      const target = Math.min(1, Math.max(0, Number(payload.level) || 0));
      const attack = target > levelSmoothed ? 0.5 : 0.08;
      levelSmoothed += (target - levelSmoothed) * attack;
      if (payload.source === 'live') levelSource = 'live';
      const src = document.getElementById('visualizerSource');
      const src2 = document.getElementById('visualizerSource2');
      if (src) src.textContent = levelSource === 'live' ? 'Live level' : 'Simulated';
      if (src2) src2.textContent = levelSource === 'live' ? 'Live level' : 'Simulated';
    });

    api.onAudio((payload) => {
      if (!payload || typeof payload !== 'object') return;
      if (volumeGesture && Array.isArray(payload.devices) && gestureBlocks(volumeGesture.deviceId)) {
        const dev = payload.devices.find((d) => d.id === volumeGesture.deviceId);
        if (dev) {
          dev.volume = volumeGesture.volume;
          dev.muted = volumeGesture.muted;
        }
      }
      state.audio = payload;
      renderAudio();
    });

    api.onMic((payload) => {
      if (!payload || typeof payload !== 'object') return;
      state.mic = {
        status: typeof payload.status === 'string' ? payload.status : 'unavailable',
        muted: Boolean(payload.muted),
        level: clamp(Math.round(Number(payload.level) || 0), 0, 100),
        name: typeof payload.name === 'string' ? payload.name : ''
      };
      renderMic();
    });

    api.onPin((payload) => {
      state.pinned = Boolean(payload && payload.pinned);
      toggleClass(pinBtn, 'active', state.pinned);
      setAttr(pinBtn, 'aria-pressed', state.pinned ? 'true' : 'false');
    });

    api.onSystem((payload) => {
      if (!payload || typeof payload !== 'object') return;
      state.quick = {
        wifi: typeof payload.wifi === 'boolean' ? payload.wifi : null,
        bluetooth: typeof payload.bluetooth === 'boolean' ? payload.bluetooth : null,
        dnd: Boolean(payload.dnd),
        night: typeof payload.nightLight === 'boolean' ? payload.nightLight : null
      };
      renderQuickSettings();
    });

    api.onWeather((payload) => {
      if (!payload || typeof payload !== 'object') return;
      state.weather = { ...state.weather, ...payload };
      renderWeather();
    });

    api.onSettings((payload) => {
      if (!payload || typeof payload !== 'object') return;
      state.settings = { ...state.settings, ...payload };
      applySettingsToUi();
      renderWeather();
      renderMedia();
    });

    if (api.onUpdateStatus) {
      api.onUpdateStatus((payload) => updateStatusLine(payload));
    }

    api.onToggle(() => toggleExpanded());
    api.onExpand(() => setExpanded(true, { openedByHover: false }));
    api.onCollapse(() => setExpanded(false, { openedByHover: false }));

    if (api.onWindowHidden) {
      api.onWindowHidden(() => {
        toggleClass(island, 'window-hidden', true);
        syncVisualizerLoop();
      });
    }
    if (api.onWindowVisible) {
      api.onWindowVisible(() => {
        toggleClass(island, 'window-hidden', false);
        updateClock();
        syncVisualizerLoop();
      });
    }
  }

  // -------------------- Events --------------------
  function wireEvents() {
    const setVisualizer = document.getElementById('setVisualizer');
    const setAlbumArt = document.getElementById('setAlbumArt');
    const setCompactVisualizer = document.getElementById('setCompactVisualizer');
    const btnCheckNow = document.getElementById('btnCheckNow');
    const btnRestartUpdate = document.getElementById('btnRestartUpdate');

    const bindCardEnlarge = (el) => {
      if (!el) return;
      let timer = null;
      el.addEventListener('pointerenter', () => {
        if (timer) window.clearTimeout(timer);
        timer = null;
        el.classList.add('is-hovered');
      });
      el.addEventListener('pointerleave', () => {
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => el.classList.remove('is-hovered'), 2000);
      });
    };
    bindCardEnlarge(document.getElementById('heroCard'));
    bindCardEnlarge(document.querySelector('.music-detail-card'));

    function showSettingsPage(page) {
      settingsPage = clamp(page, 1, 2);
      const p1 = document.getElementById('settingsPage1');
      const p2 = document.getElementById('settingsPage2');
      const label = document.getElementById('settingsPageLabel');
      if (p1 && p2) {
        p1.classList.toggle('active', settingsPage === 1);
        p2.classList.toggle('active', settingsPage === 2);
      }
      if (label) label.textContent = `${settingsPage} / 2`;
    }

    if (btnSettingsPrev) btnSettingsPrev.addEventListener('click', (e) => { e.stopPropagation(); showSettingsPage(1); });
    if (btnSettingsNext) btnSettingsNext.addEventListener('click', (e) => { e.stopPropagation(); showSettingsPage(2); });
    if (btnCheckNow) btnCheckNow.addEventListener('click', async () => {
      const st = await api.checkForUpdates();
      updateStatusLine(st);
    });
    if (btnRestartUpdate) btnRestartUpdate.addEventListener('click', () => api.installUpdate());

    if (setVisualizer) setVisualizer.addEventListener('change', () => {
      api.setSettings({ visualizerStyle: setVisualizer.value }).catch(() => {});
      renderVisualizer();
      syncVisualizerLoop();
    });
    if (setAlbumArt) setAlbumArt.addEventListener('change', () => {
      api.setSettings({ showAlbumArt: Boolean(setAlbumArt.checked) }).catch(() => {});
      renderMedia();
    });
    if (setCompactVisualizer) setCompactVisualizer.addEventListener('change', () => {
      api.setSettings({ showCompactVisualizer: Boolean(setCompactVisualizer.checked) }).catch(() => {});
      syncVisualizerLoop();
    });
    if (setBorderGlow) setBorderGlow.addEventListener('change', () => {
      api.setSettings({ borderGlow: Boolean(setBorderGlow.checked) }).catch(() => {});
      syncVisualizerLoop();
    });
    if (setFahrenheit) setFahrenheit.addEventListener('change', () => {
      const weatherUnit = setFahrenheit.checked ? 'F' : 'C';
      state.settings = { ...state.settings, weatherUnit };
      api.setSettings({ weatherUnit }).catch(() => {});
      renderWeather();
    });
    if (setClock24Hour) setClock24Hour.addEventListener('change', () => {
      const clock24Hour = Boolean(setClock24Hour.checked);
      state.settings = { ...state.settings, clock24Hour };
      api.setSettings({ clock24Hour }).catch(() => {});
      updateClock(true);
    });
    if (btnCityFind) btnCityFind.addEventListener('click', (e) => {
      e.stopPropagation();
      searchWeatherCity();
    });
    if (setCity) setCity.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        searchWeatherCity();
      }
    });
    if (weatherUnitBtn) weatherUnitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const weatherUnit = state.settings.weatherUnit === 'F' ? 'C' : 'F';
      state.settings = { ...state.settings, weatherUnit };
      if (setFahrenheit) setFahrenheit.checked = weatherUnit === 'F';
      api.setSettings({ weatherUnit }).catch(() => {});
      renderWeather();
    });

    island.addEventListener('pointerenter', onIslandPointerEnter);
    island.addEventListener('pointerleave', onIslandPointerLeave);

    compact.addEventListener('pointerdown', onCompactPointerDown);
    compact.addEventListener('pointermove', onCompactPointerMove);
    compact.addEventListener('pointerup', onCompactPointerUp);
    compact.addEventListener('pointercancel', onCompactPointerCancel);

    panelHeader.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (state.expanded) setExpanded(false, { openedByHover: false });
    });

    tabButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.dataset.tab) switchTab(btn.dataset.tab);
      });
    });

    gearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      switchTab(state.activeTab === 'settings' ? 'home' : 'settings');
    });
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.togglePin().then((res) => {
        if (res && typeof res.pinned === 'boolean') {
          state.pinned = res.pinned;
          toggleClass(pinBtn, 'active', state.pinned);
          setAttr(pinBtn, 'aria-pressed', state.pinned ? 'true' : 'false');
        }
      }).catch(() => {});
    });
    powerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.quitApp().catch(() => {});
    });
    heroMusicBtn.addEventListener('click', (e) => { e.stopPropagation(); switchTab('music'); });
    shortcutQuickBtn.addEventListener('click', (e) => { e.stopPropagation(); switchTab('quick'); });
    bottomQuickBtn.addEventListener('click', (e) => { e.stopPropagation(); switchTab('quick'); });
    weatherSetCityBtn.addEventListener('click', (e) => { e.stopPropagation(); switchTab('settings'); });
    moreOpenLogs.addEventListener('click', (e) => { e.stopPropagation(); api.openLogs(); });

    btnPrev.addEventListener('click', (e) => { e.stopPropagation(); api.mediaCommand('previous'); });
    btnNext.addEventListener('click', (e) => { e.stopPropagation(); api.mediaCommand('next'); });
    btnPlayPause.addEventListener('click', (e) => {
      e.stopPropagation();
      const playing = state.media && state.media.status === 'ok' && state.media.isPlaying;
      api.mediaCommand(playing ? 'pause' : 'play');
    });

    // Output card wheel and closed device button share the same device step.
    outputDeviceCard.addEventListener('wheel', (e) => {
      if (getAudioDevices().length === 0) return;
      e.preventDefault();
      stepOutputDevice(e.deltaY < 0 ? -1 : 1);
    }, { passive: false });
    outputDeviceCard.addEventListener('click', (e) => {
      e.stopPropagation();
      switchTab('volume');
    });

    volumeDevice.addEventListener('wheel', (e) => {
      if (dropdownOpen) return;
      if (getAudioDevices().length === 0) return;
      e.preventDefault();
      stepOutputDevice(e.deltaY < 0 ? -1 : 1);
    }, { passive: false });

    volumeDevice.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdownOpen ? closeDropdown() : openDropdown();
    });
    volumeDevice.addEventListener('keydown', handleDropdownKeys);
    volumeDeviceList.addEventListener('keydown', handleDropdownKeys);

    btnMicMute.addEventListener('click', (e) => { e.stopPropagation(); toggleMicMute(); });
    btnMicDevices.addEventListener('click', (e) => {
      e.stopPropagation();
      micDropdownOpen ? closeMicDropdown() : openMicDropdown();
    });

    document.addEventListener('click', (e) => {
      if (dropdownOpen && !volumeDeviceWrap.contains(e.target) && !volumeDeviceList.contains(e.target)) {
        closeDropdown();
      }
      if (micDropdownOpen && !e.target.closest('.mic-dropdown-wrap')) {
        closeMicDropdown();
      }
    });

    // Volume slider: immediate UI, throttled worker commands, wheel + keyboard
    volumeSlider.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const device = getSelectedAudioDevice();
      if (!device) return;
      const visible = getVisibleVolumeState(device);
      holdGesture(device, visible.volume, visible.muted, true);
    });

    function endVolumeDrag() {
      if (!volumeGesture || !volumeGesture.dragging) return;
      volumeGesture.dragging = false;
      volumeGesture.until = Date.now() + 800;
    }

    volumeSlider.addEventListener('pointerup', endVolumeDrag);
    volumeSlider.addEventListener('pointercancel', endVolumeDrag);

    volumeSlider.addEventListener('input', () => {
      setVolumeImmediate(Number(volumeSlider.value));
    });

    volumeSlider.addEventListener('wheel', (e) => {
      e.preventDefault();
      const step = e.shiftKey ? 1 : 2;
      if (e.deltaMode !== 0) {
        const dir = e.deltaY < 0 ? 1 : (e.deltaY > 0 ? -1 : 0);
        if (dir) setVolumeImmediate(Number(volumeSlider.value) + dir * step);
        return;
      }
      wheelAccum += e.deltaY;
      const NOTCH = 100;
      if (Math.abs(wheelAccum) < NOTCH) return;
      const notches = Math.trunc(wheelAccum / NOTCH);
      wheelAccum -= notches * NOTCH;
      setVolumeImmediate(Number(volumeSlider.value) + (-notches) * step);
    }, { passive: false });

    volumeSlider.addEventListener('keydown', (e) => {
      const cur = Number(volumeSlider.value) || 0;
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = cur + 2;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = cur - 2;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = 100;
      if (next !== null) {
        e.preventDefault();
        setVolumeImmediate(next);
      }
    });

    btnVolumeMute.addEventListener('click', (e) => {
      e.stopPropagation();
      const device = getSelectedAudioDevice();
      if (!device) return;
      sendPendingVolume();
      const visible = getVisibleVolumeState(device);
      const nextMuted = !visible.muted;
      holdGesture(device, visible.volume, nextMuted, false);
      renderAudio();
      audioWrites += 1;
      api.audioCommand({ action: 'set-mute', deviceId: device.id, muted: nextMuted })
        .catch((err) => console.error('Failed to set mute:', err))
        .finally(() => {
          audioWrites = Math.max(0, audioWrites - 1);
        });
    });

    qsWifi.addEventListener('click', () => {
      if (state.quick.wifi !== null) setQuick('wifi', !state.quick.wifi);
    });
    qsBt.addEventListener('click', () => {
      if (state.quick.bluetooth !== null) setQuick('bluetooth', !state.quick.bluetooth);
    });
    qsDnd.addEventListener('click', () => setQuick('dnd', !state.quick.dnd));
    qsNight.addEventListener('click', () => setQuick('nightlight', true));

    btnScreenshot.addEventListener('click', () => {
      pressButton(btnScreenshot);
      flashCamera();
      setText(cameraStatus, 'Screenshot captured (visual demo).');
      window.setTimeout(() => setText(cameraStatus, 'Visual demo only.'), 1500);
    });

    btnRecord.addEventListener('click', () => {
      pressButton(btnRecord);
      const recording = btnRecord.dataset.recording === 'true';
      if (recording) {
        btnRecord.dataset.recording = 'false';
        toggleClass(btnRecord, 'recording', false);
        setAttr(btnRecord, 'aria-pressed', 'false');
        setText(cameraStatus, 'Recording stopped (visual demo).');
      } else {
        btnRecord.dataset.recording = 'true';
        toggleClass(btnRecord, 'recording', true);
        setAttr(btnRecord, 'aria-pressed', 'true');
        setText(cameraStatus, 'Recording... (visual demo).');
      }
      window.setTimeout(() => {
        if (btnRecord.dataset.recording !== 'true') setText(cameraStatus, 'Visual demo only.');
      }, 1500);
    });

    quickAppsBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.quick-app-btn');
      if (!btn) return;
      e.stopPropagation();
      api.openQuickApp(Number(btn.dataset.index)).catch(() => {});
    });

    btnSaveSettings.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSettingsFromForm();
    });

    btnOpenLogs.addEventListener('click', (e) => {
      e.stopPropagation();
      api.openLogs();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (dropdownOpen) {
          closeDropdown();
          return;
        }
        if (micDropdownOpen) {
          closeMicDropdown();
          return;
        }
        if (state.expanded) setExpanded(false, { openedByHover: false });
      }
    });
  }

  // -------------------- Init --------------------
  function markStaggerItems() {
    document.querySelectorAll('#tab-home .dash-card').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-music .music-detail-card').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-quick .qs-tile').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-bluetooth .bt-list-header, #tab-bluetooth .bt-list').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-more .more-card').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-volume .volume-card').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-performance .perf-block').forEach((el) => el.classList.add('stagger-item'));
    document.querySelectorAll('#tab-settings .settings-col').forEach((el) => el.classList.add('stagger-item'));
  }

  async function loadInitialSettings() {
    try {
      const s = await api.getSettings();
      if (s && typeof s === 'object') {
        state.settings = { ...state.settings, ...s };
        applySettingsToUi();
        renderWeather();
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  }

  function startClock() {
    updateClock();
    startCompactCycle();
    if (!clockTimer) {
      const refresh = () => {
        updateClock();
        renderBattery();
      };
      refresh();
      refreshTimer = window.setInterval(refresh, 5000);
    }
    const scheduleNextMinute = () => {
      const now = new Date();
      const delay = 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 15;
      clockTimer = window.setTimeout(() => {
        clockTimer = null;
        updateClock();
        scheduleNextMinute();
      }, delay);
    };
    scheduleNextMinute();
  }

function stopClock() {
    if (clockTimer) {
      window.clearTimeout(clockTimer);
      clockTimer = null;
    }
    if (refreshTimer) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
    stopCompactCycle();
  }

  function onVisibilityChange() {
    toggleClass(island, 'window-hidden', Boolean(document.hidden));
    if (document.hidden) {
      stopClock();
      stopChartTimer();
      stopVisualizerLoop();
    } else {
      startClock();
      startChartTimer();
      syncVisualizerLoop();
    }
  }

  function init() {
    try {
      markStaggerItems();
      ensureQuickAppTargets();
      renderQuickAppsBar();
      wireEvents();
      wireIpc();
      renderBattery();
      renderMedia();
      renderOutputCard();
      renderMic();
      document.addEventListener('visibilitychange', onVisibilityChange);
      if (!document.hidden) {
        startClock();
        startChartTimer();
      }
      loadInitialSettings();
      setExpanded(false, { openedByHover: false });
      api.setInteractive(false);
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      showTabError(message);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
