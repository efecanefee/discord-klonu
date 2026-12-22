// SandalyeciMetin masaüstü uygulaması (Electron).
// Canlı web sitesini kendi penceresinde açar; böylece web'e gelen her güncelleme
// masaüstüne de anında gelir. Web'in yapamadığı iki şeyi ekler:
//   1) Oyundayken de çalışan bas-konuş ve mikrofon kısayolu (sistem geneli tuş dinleme)
//   2) Ekran paylaşımı için pencere/ekran seçici
// Ad ve adres package.json'daki "productName" ve "appUrl" alanlarından gelir.
const path = require('path');
const fs = require('fs');
const {
  app, BrowserWindow, Tray, Menu, session, desktopCapturer, ipcMain, shell, nativeImage,
} = require('electron');
const pkg = require('../package.json');
const { codeToKeycode } = require('./keymap');

const APP_NAME = pkg.productName;
const APP_URL = process.env.DESKTOP_APP_URL || pkg.appUrl;
const APP_ORIGIN = new URL(APP_URL).origin;
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.png');

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.efecanefee.sandalyecimetin');
// Katılma/ayrılma sesleri kullanıcı tıklamadan da çalsın
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;

const isAppUrl = (url) => {
  try { return new URL(url).origin === APP_ORIGIN; } catch { return false; }
};

// ---------- Pencere konumu/boyutu hatırlansın ----------
const statePath = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath(), 'utf8')); } catch { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  const state = { ...loadState(), bounds: win.getNormalBounds(), maximized: win.isMaximized() };
  try { fs.writeFileSync(statePath(), JSON.stringify(state)); } catch { /* önemli değil */ }
}
function setPref(key, value) {
  const state = loadState();
  state[key] = value;
  try { fs.writeFileSync(statePath(), JSON.stringify(state)); } catch { /* önemli değil */ }
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  const state = loadState();
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    ...(state.bounds || {}),
    minWidth: 940,
    minHeight: 560,
    title: APP_NAME,
    icon: ICON_PATH,
    backgroundColor: '#0F172A',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      // Pencere arka planda/küçültülmüşken ses ve bağlantı yavaşlamasın
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  if (state.maximized) win.maximize();

  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });

  // Kapat düğmesi uygulamayı kapatmaz, sistem tepsisine gizler (sesli sohbet sürsün)
  // ("Kapatınca tepsiye küçült" tepsi menüsünden kapatılabilir)
  win.on('close', (e) => {
    saveState();
    if (!quitting && loadState().closeToTray !== false) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('resized', saveState);
  win.on('moved', saveState);
  win.on('page-title-updated', (e) => e.preventDefault());

  const wc = win.webContents;

  // Uygulama dışı bağlantılar varsayılan tarayıcıda açılsın
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  // İnternet yoksa boş beyaz sayfa yerine "tekrar dene" ekranı
  wc.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ABORTED */) return;
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || APP_URL } });
  });

  wc.on('context-menu', (_e, params) => buildContextMenu(params).popup({ window: win }));

  win.loadURL(APP_URL);
}

// ---------- Sağ tık menüsü (Electron'da varsayılan olarak yok) ----------
function buildContextMenu(params) {
  const items = [];
  const wc = win.webContents;
  if (params.misspelledWord) {
    params.dictionarySuggestions.slice(0, 5).forEach((s) => items.push({ label: s, click: () => wc.replaceMisspelling(s) }));
    if (params.dictionarySuggestions.length) items.push({ type: 'separator' });
  }
  if (params.linkURL && /^https?:/i.test(params.linkURL)) {
    items.push({ label: 'Bağlantıyı tarayıcıda aç', click: () => shell.openExternal(params.linkURL) });
    items.push({ label: 'Bağlantıyı kopyala', click: () => require('electron').clipboard.writeText(params.linkURL) });
    items.push({ type: 'separator' });
  }
  if (params.mediaType === 'image') {
    items.push({ label: 'Resmi kopyala', click: () => wc.copyImageAt(params.x, params.y) });
    items.push({ type: 'separator' });
  }
  if (params.isEditable) {
    items.push({ label: 'Kes', role: 'cut', enabled: params.editFlags.canCut });
    items.push({ label: 'Kopyala', role: 'copy', enabled: params.editFlags.canCopy });
    items.push({ label: 'Yapıştır', role: 'paste', enabled: params.editFlags.canPaste });
    items.push({ label: 'Tümünü seç', role: 'selectAll' });
  } else if (params.selectionText) {
    items.push({ label: 'Kopyala', role: 'copy' });
  }
  if (!items.length || items[items.length - 1].type === 'separator') {
    if (items.length) items.pop();
  }
  if (!items.length) items.push({ label: 'Yenile', click: () => wc.reload() });
  return Menu.buildFromTemplate(items);
}

// Menü çubuğu gizli ama kısayolları (Ctrl+R, yakınlaştırma, geliştirici araçları) çalışsın
function setAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Görünüm',
      submenu: [
        { role: 'reload', label: 'Yenile' },
        { role: 'forceReload', label: 'Zorla yenile' },
        { role: 'toggleDevTools', label: 'Geliştirici araçları' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Gerçek boyut' },
        { role: 'zoomIn', label: 'Yakınlaştır' },
        { role: 'zoomOut', label: 'Uzaklaştır' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Tam ekran' },
      ],
    },
    { label: 'Düzen', submenu: [{ role: 'undo' }, { role: 'redo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  ]));
}

// ---------- Sistem tepsisi ----------
function createTray() {
  const image = nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip(APP_NAME);
  tray.on('click', showWindow);
  refreshTrayMenu();
}
function refreshTrayMenu() {
  if (!tray) return;
  const openAtLogin = app.getLoginItemSettings().openAtLogin;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${APP_NAME}'i aç`, click: showWindow },
    {
      label: 'Windows açılınca başlat',
      type: 'checkbox',
      checked: openAtLogin,
      enabled: app.isPackaged,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] });
        refreshTrayMenu();
      },
    },
    {
      label: 'Kapatınca tepsiye küçült',
      type: 'checkbox',
      checked: loadState().closeToTray !== false,
      click: (item) => { setPref('closeToTray', item.checked); },
    },
    { type: 'separator' },
    { label: 'Çıkış', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- İzinler: mikrofon, kamera, bildirim yalnızca uygulamanın kendi adresine ----------
const ALLOWED_PERMISSIONS = new Set([
  'media', 'notifications', 'fullscreen', 'clipboard-read', 'clipboard-sanitized-write',
  'speaker-selection', 'display-capture', 'idle-detection', 'keyboardLock', 'pointerLock',
]);
function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = details.requestingUrl || wc.getURL();
    callback(isAppUrl(origin) && ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => (
    isAppUrl(requestingOrigin) && ALLOWED_PERMISSIONS.has(permission)
  ));
  ses.setSpellCheckerLanguages(['tr-TR', 'en-US']);

  // Ekran paylaşımı: kendi seçicimizi açıp kullanıcının seçtiğini ver
  ses.setDisplayMediaRequestHandler((request, callback) => {
    if (!isAppUrl(request.securityOrigin)) { callback(null); return; }
    openScreenPicker().then((choice) => {
      if (!choice) { callback(null); return; }
      const streams = { video: choice.source };
      // Sistem sesi (loopback) yalnızca Windows'ta destekleniyor
      if (choice.audio && request.audioRequested && process.platform === 'win32') streams.audio = 'loopback';
      callback(streams);
    }).catch(() => callback(null));
  });
}

let pickerOpen = null;
function openScreenPicker() {
  if (pickerOpen) return pickerOpen;
  pickerOpen = new Promise((resolve) => {
    let sources = [];
    let done = false;
    const picker = new BrowserWindow({
      parent: win || undefined,
      modal: !!win,
      width: 760,
      height: 560,
      resizable: true,
      minimizable: false,
      maximizable: false,
      title: 'Ekran paylaş',
      icon: ICON_PATH,
      backgroundColor: '#0F172A',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'picker-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    picker.setMenuBarVisibility(false);

    const finish = (choice) => {
      if (done) return;
      done = true;
      ipcMain.removeHandler('picker:sources');
      ipcMain.removeListener('picker:choose', onChoose);
      pickerOpen = null;
      if (!picker.isDestroyed()) picker.destroy();
      resolve(choice);
    };
    const onChoose = (e, payload) => {
      if (e.sender !== picker.webContents) return;
      const source = payload && sources.find((s) => s.id === payload.id);
      finish(source ? { source: { id: source.id, name: source.name }, audio: !!payload.audio } : null);
    };

    ipcMain.handle('picker:sources', async (e) => {
      if (e.sender !== picker.webContents) return [];
      sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
      });
      return sources.map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }));
    });
    ipcMain.on('picker:choose', onChoose);
    picker.on('closed', () => finish(null));
    picker.once('ready-to-show', () => picker.show());
    picker.loadFile(path.join(__dirname, 'picker.html'));
  });
  return pickerOpen;
}

// ---------- Oyundayken de çalışan bas-konuş ----------
// Tuşlar uygulama odaktayken web sayfasının kendisi tarafından zaten yakalanıyor.
// Burada yalnızca pencere odakta DEĞİLKEN basılan tuşları sayfaya iletiyoruz
// (bırakma her zaman iletilir; sayfa çift bırakmayı kendisi yok sayar).
const shortcuts = { ptt: null, mute: null };
let hookActive = false;

function sendShortcut(type) {
  if (win && !win.isDestroyed()) win.webContents.send('desktop:shortcut', type);
}

function startGlobalHook() {
  try {
    const { uIOhook } = require('uiohook-napi');
    uIOhook.on('keydown', (e) => {
      const focused = !!win && win.isFocused();
      if (shortcuts.ptt !== null && e.keycode === shortcuts.ptt && !focused) sendShortcut('ptt-down');
      if (shortcuts.mute !== null && e.keycode === shortcuts.mute && !focused) sendShortcut('mute-toggle');
    });
    uIOhook.on('keyup', (e) => {
      if (shortcuts.ptt !== null && e.keycode === shortcuts.ptt) sendShortcut('ptt-up');
    });
    uIOhook.start();
    hookActive = true;
    app.on('will-quit', () => { try { uIOhook.stop(); } catch { /* kapanıyor */ } });
  } catch (err) {
    console.error('Genel kısayol dinleyicisi başlatılamadı:', err);
    hookActive = false;
  }
}

function setupIpc() {
  ipcMain.on('desktop:version', (e) => { e.returnValue = app.getVersion(); });
  ipcMain.handle('desktop:set-shortcuts', (e, payload) => {
    if (!win || e.sender !== win.webContents || !isAppUrl(e.senderFrame?.url || '')) return false;
    shortcuts.ptt = codeToKeycode(payload?.ptt);
    shortcuts.mute = codeToKeycode(payload?.mute);
    return hookActive;
  });
  ipcMain.on('desktop:focus', (e) => {
    if (win && e.sender === win.webContents) showWindow();
  });
}

// ---------- Otomatik güncelleme (GitHub Releases) ----------
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.checkForUpdatesAndNotify().catch(() => { /* çevrimdışı vb. */ });
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
  } catch (err) {
    console.error('Güncelleme denetlenemedi:', err);
  }
}

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });

app.whenReady().then(() => {
  setAppMenu();
  setupPermissions();
  setupIpc();
  createWindow();
  createTray();
  startGlobalHook();
  setupAutoUpdate();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
