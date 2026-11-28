'use strict';
/**
 * Planwerk – Hauptprozess.
 *
 * Sicherheitsgrundsätze:
 *  - Oberfläche läuft in einer Sandbox (contextIsolation, sandbox, kein Node)
 *  - Eigenes Protokoll app://planwerk mit strikter Content-Security-Policy
 *  - Die Oberfläche darf KEINE Netzwerkverbindungen aufbauen
 *  - Keine Navigation/Popups, keine Berechtigungen (Kamera, Mikrofon …)
 *  - IPC nur vom eigenen Fenster, jede Eingabe wird im Modell geprüft
 *  - Daten verschlüsselt (AES-256-GCM), Schlüssel durch Windows (DPAPI) geschützt
 */
const {
  app, BrowserWindow, ipcMain, session, shell, protocol, dialog, safeStorage,
  Notification, Menu, Tray, nativeImage, powerMonitor, clipboard,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const config = require('./config');
const { SecureStore, writeAtomic, exportEncrypt, exportDecrypt } = require('./secure-file');
const { Workspace, createWorkspaceData, repairWorkspace, OpError } = require('./model');
const { HostServer } = require('./host');
const { RemoteWorkspace, pair } = require('./client');
const { generateHostCertificate, lanAddresses, buildConnectionString, fpShort, validHost } = require('./net-util');
const { Updater } = require('./updater');
const UPDATE_KEY = require('./update-key');

// ------------------------------------------------------------ Start-Setup --
app.setAppUserModelId(config.APP_ID);
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || null;
const PORTABLE_FILE = process.env.PORTABLE_EXECUTABLE_FILE || null;
app.setPath('userData', path.join(app.getPath('appData'), 'Planwerk'));
const APPDATA_DATA_DIR = path.join(app.getPath('userData'), 'data');
/**
 * Speicherort der (verschlüsselten) Daten.
 * Standard: %APPDATA%\Planwerk\data
 * Portabel: Existiert neben der .exe ein Ordner «Planwerk-Daten», liegen die
 * Daten dort – pro PC und Windows-Konto in einem eigenen Unterordner. So kann
 * der Ordner per Synology Drive/OneDrive synchronisiert werden, ohne dass sich
 * mehrere PCs in die Quere kommen. Browser-Caches bleiben immer in %APPDATA%.
 */
const DATA_DIR = (() => {
  const base = PORTABLE_DIR && path.join(PORTABLE_DIR, 'Planwerk-Daten');
  if (!base || !fs.existsSync(base)) return APPDATA_DATA_DIR;
  const device = `${os.hostname()}-${os.userInfo().username}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  const dir = path.join(base, device);
  try {
    // Bisherige Daten aus %APPDATA% einmalig übernehmen (Original bleibt als Sicherung).
    if (!fs.existsSync(path.join(dir, 'workspace.sbx')) && fs.existsSync(path.join(APPDATA_DATA_DIR, 'workspace.sbx'))) {
      fs.cpSync(APPDATA_DATA_DIR, dir, { recursive: true, errorOnExist: false });
    }
  } catch { /* dann eben frisch beginnen */ }
  return dir;
})();
const RENDERER_DIR = path.join(__dirname, '..', 'dist', 'renderer');
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.png');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
// Sandbox für alle Renderer erzwingen. (Ausnahme nur für Linux-Root in
// Test-Containern, wo Chromium ohne --no-sandbox nicht startet – betrifft Windows nie.)
if (!(process.platform === 'linux' && process.getuid && process.getuid() === 0)) app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json',
};

// ------------------------------------------------------------------ Zustand --
let win = null;
let tray = null;
let quitting = false;
let keyInfo = null;
let workspace = null;
let workspaceStore = null;
let localStore = null;
let localState = null;
let host = null;
let updater = null;
const remotes = new Map();
const pendingJoins = new Map();
const hostLog = [];

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
};

// ---------------------------------------------------- Schlüssel & Speicher --
function loadKey() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const protectedFile = path.join(DATA_DIR, 'key.bin');
  const rawFile = path.join(DATA_DIR, 'key.raw');
  if (fs.existsSync(protectedFile)) {
    const key = Buffer.from(safeStorage.decryptString(fs.readFileSync(protectedFile)), 'base64');
    return { key, protected: true };
  }
  if (fs.existsSync(rawFile)) return { key: fs.readFileSync(rawFile), protected: false };
  const key = crypto.randomBytes(32);
  if (safeStorage.isEncryptionAvailable()) {
    writeAtomic(protectedFile, safeStorage.encryptString(key.toString('base64')));
    return { key, protected: true };
  }
  writeAtomic(rawFile, key);
  return { key, protected: false };
}

function defaultLocal() {
  return {
    connections: [],
    hostCert: null,
    ui: { theme: 'dark', autoUpdate: true, onboarded: false, bounds: null, trayHint: false },
  };
}

function saveLocal() { localStore.saveSoon(localState); }

function initData() {
  keyInfo = loadKey();
  workspaceStore = new SecureStore({
    file: path.join(DATA_DIR, 'workspace.sbx'), key: keyInfo.key, name: 'workspace', backupDir: path.join(DATA_DIR, 'backups'),
  });
  localStore = new SecureStore({ file: path.join(DATA_DIR, 'local.sbx'), key: keyInfo.key, name: 'local' });
  const data = workspaceStore.load(() => createWorkspaceData(os.userInfo().username || 'Ich'));
  localState = { ...defaultLocal(), ...localStore.load(defaultLocal) };
  localState.ui = { ...defaultLocal().ui, ...(localState.ui || {}) };
  workspace = new Workspace(repairWorkspace(data), {
    onChange: onWorkspaceChange,
    isOnline: (id) => !!(host && host.isOnline(id)),
  });
  workspaceStore.saveNow(workspace.data);
  saveLocal();
}

function onWorkspaceChange(aff) {
  workspaceStore.saveSoon(workspace.data);
  const d = workspace.deltaFor(workspace.ownerActor(), aff);
  if (Object.values(d).some((v) => v !== undefined)) send('ws:delta', 'local', d);
  if (host && host.running) host.broadcast(aff);
}

// ------------------------------------------------------------- Host-Modus --
function hostEvent(evt) {
  const entry = { at: Date.now(), ...evt };
  if (evt.deviceId) {
    const d = workspace.data.devices[evt.deviceId];
    if (d) entry.name = `${d.userName} (${d.name})`;
  }
  hostLog.unshift(entry);
  if (hostLog.length > 100) hostLog.length = 100;
  sendHostStatus();
}

async function ensureCert() {
  if (!localState.hostCert) {
    localState.hostCert = await generateHostCertificate();
    localStore.saveNow(localState);
  }
  return localState.hostCert;
}

function hostStatus() {
  const cert = localState.hostCert;
  return {
    running: !!(host && host.running),
    port: workspace.data.settings.port,
    requireApproval: workspace.data.settings.requireApproval,
    addresses: lanAddresses(),
    fingerprint: cert ? cert.fingerprint : null,
    fingerprintShort: cert ? fpShort(cert.fingerprint) : null,
    devices: workspace.listDevices(),
    invites: workspace.listInvites(),
    online: host ? host.onlineCount() : 0,
    workspaceName: workspace.data.name,
    pendingJoins: [...pendingJoins.values()].map((p) => p.info),
    log: hostLog.slice(0, 40),
  };
}
function sendHostStatus() { send('host:status', hostStatus()); updateTray(); }

async function startHost() {
  const cert = await ensureCert();
  if (!host) {
    host = new HostServer({
      workspace,
      appVersion: app.getVersion(),
      onJoinRequest,
      onEvent: hostEvent,
      onPresenceChange: () => {
        const aff = Workspace.affected();
        aff.members = true;
        onWorkspaceChange(aff);
        sendHostStatus();
      },
    });
  }
  await host.start({ port: workspace.data.settings.port, key: cert.key, cert: cert.cert });
  workspace.setSettings({ hostEnabled: true });
  sendHostStatus();
}

async function stopHost({ remember = true } = {}) {
  if (host) await host.stop();
  for (const [, p] of pendingJoins) p.finish(false);
  if (remember) workspace.setSettings({ hostEnabled: false });
  sendHostStatus();
}

function onJoinRequest(req) {
  return new Promise((resolve) => {
    const reqId = crypto.randomBytes(8).toString('hex');
    const info = { reqId, userName: req.userName, deviceName: req.deviceName, ip: req.ip, role: req.role, at: Date.now() };
    let timer = null;
    let poll = null;
    const finish = (ok) => {
      if (!pendingJoins.has(reqId)) return;
      pendingJoins.delete(reqId);
      clearTimeout(timer);
      clearInterval(poll);
      send('host:joinClosed', reqId);
      sendHostStatus();
      resolve(!!ok);
    };
    timer = setTimeout(() => finish(false), req.timeoutMs);
    poll = setInterval(() => { if (req.isClosed()) finish(false); }, 1000);
    pendingJoins.set(reqId, { info, finish });
    send('host:joinRequest', info);
    sendHostStatus();
    if (win) {
      if (!win.isVisible()) win.show();
      win.flashFrame(true);
      if (!win.isFocused() && Notification.isSupported()) {
        new Notification({ title: 'Planwerk', body: `${req.userName} (${req.deviceName}) möchte deinem Arbeitsbereich beitreten.` }).show();
      }
    }
  });
}

// ------------------------------------------------------------ Verbindungen --
function workspaceList() {
  return [
    { id: 'local', kind: 'local', label: workspace.data.name, status: 'online' },
    ...[...remotes.values()].map((r) => ({
      id: r.profile.id, kind: 'remote', label: r.profile.label, hostName: r.profile.hostName,
      host: r.profile.host, port: r.profile.port, status: r.status, error: r.error,
      fingerprintShort: fpShort(r.profile.fingerprint),
    })),
  ];
}

function startRemote(profile) {
  const r = new RemoteWorkspace(profile);
  r.on('status', () => send('ws:list', workspaceList()));
  r.on('snapshot', (view) => send('ws:snapshot', profile.id, view));
  r.on('delta', (d) => send('ws:delta', profile.id, d));
  remotes.set(profile.id, r);
  r.start();
}

// ------------------------------------------------------------------ Fenster --
function createWindow() {
  const b = localState.ui.bounds || {};
  const dark = localState.ui.theme !== 'light';
  win = new BrowserWindow({
    width: b.width || 1440,
    height: b.height || 900,
    x: b.x, y: b.y,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: dark ? '#0d0b0a' : '#f6f3ee',
    title: 'Planwerk',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayFor(localState.ui.theme),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
      devTools: !app.isPackaged,
      safeDialogs: true,
    },
  });
  win.loadURL('app://planwerk/index.html');
  win.once('ready-to-show', () => {
    if (b.maximized) win.maximize();
    win.show();
  });
  const saveBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    localState.ui.bounds = { ...(win.isMaximized() ? localState.ui.bounds || {} : win.getBounds()), maximized: win.isMaximized() };
    saveLocal();
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('focus', () => win.flashFrame(false));
  win.on('close', (e) => {
    // Als Host im Hintergrund weiterlaufen, statt die Verbindung zu kappen.
    if (!quitting && host && host.running && host.onlineCount() > 0) {
      e.preventDefault();
      win.hide();
      ensureTray();
      if (!localState.ui.trayHint && Notification.isSupported()) {
        localState.ui.trayHint = true;
        saveLocal();
        new Notification({ title: 'Planwerk läuft weiter', body: 'Geräte sind verbunden. Planwerk bleibt als Host im Infobereich aktiv.' }).show();
      }
    }
  });
  win.on('closed', () => { win = null; });

  win.webContents.on('context-menu', (_e, params) => {
    const items = [];
    for (const s of params.dictionarySuggestions.slice(0, 5)) {
      items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
    }
    if (params.misspelledWord) {
      items.push({ label: 'Zum Wörterbuch hinzufügen', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      items.push({ type: 'separator' });
    }
    if (params.isEditable) {
      items.push({ label: 'Ausschneiden', role: 'cut', enabled: params.editFlags.canCut });
      items.push({ label: 'Kopieren', role: 'copy', enabled: params.editFlags.canCopy });
      items.push({ label: 'Einfügen', role: 'paste', enabled: params.editFlags.canPaste });
      items.push({ type: 'separator' });
      items.push({ label: 'Alles auswählen', role: 'selectAll' });
    } else if (params.selectionText) {
      items.push({ label: 'Kopieren', role: 'copy' });
    }
    if (params.linkURL && /^(https?:|mailto:)/i.test(params.linkURL)) {
      items.push({ type: 'separator' }, { label: 'Link im Browser öffnen', click: () => openExternalSafe(params.linkURL) });
      items.push({ label: 'Link kopieren', click: () => clipboard.writeText(params.linkURL) });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

function overlayFor(theme) {
  return theme === 'light'
    ? { color: '#efeae2', symbolColor: '#3b342d', height: 40 }
    : { color: '#110f0e', symbolColor: '#d9cfc0', height: 40 };
}

function ensureTray() {
  if (tray) return;
  const img = nativeImage.createFromPath(ICON_PATH);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }));
  tray.setToolTip('Planwerk');
  tray.on('click', () => { if (win) { win.show(); win.focus(); } else createWindow(); });
  updateTray();
}
function updateTray() {
  if (!tray) return;
  const running = host && host.running;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Planwerk öffnen', click: () => { if (win) { win.show(); win.focus(); } else createWindow(); } },
    { type: 'separator' },
    { label: running ? `Host aktiv · ${host.onlineCount()} Gerät(e) verbunden` : 'Host inaktiv', enabled: false },
    { label: 'Host stoppen', enabled: !!running, click: () => stopHost() },
    { type: 'separator' },
    { label: 'Beenden', click: () => { quitting = true; app.quit(); } },
  ]));
}

function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (['https:', 'http:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.toString());
  } catch { /* ungültige URL ignorieren */ }
}

// ---------------------------------------------------------------- Sicherheit --
function hardenSessions() {
  const ses = session.defaultSession;
  // Die Oberfläche darf keine Netzwerkverbindungen aufbauen.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_d, cb) => cb({ cancel: true }));
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write');
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  try { ses.setSpellCheckerLanguages(['de-CH', 'de']); } catch { /* je nach System nicht verfügbar */ }

  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    if (u.host !== 'planwerk') return new Response('Not found', { status: 404 });
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(RENDERER_DIR, p));
    if (!file.startsWith(RENDERER_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, {
        headers: {
          'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Content-Security-Policy': CSP,
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  contents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://planwerk/')) { e.preventDefault(); openExternalSafe(url); }
  });
  contents.on('will-redirect', (e, url) => { if (!url.startsWith('app://planwerk/')) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

// ---------------------------------------------------------------------- IPC --
function isTrusted(event) {
  try {
    if (!win || event.sender !== win.webContents || !event.senderFrame) return false;
    // Eigene Schemata haben in WHATWG-URL keinen Origin – darum Protokoll + Host prüfen.
    const u = new URL(event.senderFrame.url);
    return u.protocol === 'app:' && u.host === 'planwerk' && event.senderFrame === win.webContents.mainFrame;
  } catch {
    return false;
  }
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrusted(event)) return { ok: false, error: 'Nicht erlaubt' };
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      if (!(e instanceof OpError)) console.error(channel, e);
      return { ok: false, error: e && e.message ? e.message : 'Unbekannter Fehler' };
    }
  });
}
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');

function registerIpc() {
  handle('app:info', () => ({
    version: app.getVersion(),
    portable: !!PORTABLE_FILE,
    exePath: PORTABLE_FILE,
    dataDir: DATA_DIR,
    portableData: !!(PORTABLE_DIR && DATA_DIR.startsWith(PORTABLE_DIR)),
    keyProtected: keyInfo.protected,
    platform: process.platform,
    repo: config.UPDATE_REPO,
    hostname: os.hostname(),
    ui: localState.ui,
    connections: localState.connections.length,
  }));
  handle('ui:set', (patch) => {
    const allowed = ['theme', 'autoUpdate', 'onboarded', 'sidebar', 'hideDone', 'lastRoute', 'density'];
    for (const k of Object.keys(patch || {})) if (allowed.includes(k)) localState.ui[k] = patch[k];
    if (patch && patch.theme && win) {
      try { win.setTitleBarOverlay(overlayFor(patch.theme)); } catch { /* nicht unterstützt */ }
    }
    saveLocal();
    return localState.ui;
  });

  handle('ws:list', () => workspaceList());
  handle('ws:view', (wsId) => {
    if (wsId === 'local') return workspace.viewFor(workspace.ownerActor());
    const r = remotes.get(str(wsId, 40));
    return r ? r.view : null;
  });
  handle('ws:op', async (wsId, op) => {
    if (wsId === 'local') return workspace.apply(op, workspace.ownerActor()).result;
    const r = remotes.get(str(wsId, 40));
    if (!r) throw new Error('Arbeitsbereich nicht gefunden');
    return r.op(op);
  });

  handle('profile:set', (p) => {
    workspace.setOwnerProfile({ name: p && p.name, color: p && p.color });
    sendHostStatus();
    return true;
  });

  // ----- Host
  handle('host:status', () => hostStatus());
  handle('host:setEnabled', async (on) => {
    if (on) await startHost(); else await stopHost();
    return hostStatus();
  });
  handle('host:settings', async (patch) => {
    const p = patch || {};
    const before = workspace.data.settings.port;
    workspace.setSettings({
      ...(p.port !== undefined ? { port: p.port } : {}),
      ...(p.requireApproval !== undefined ? { requireApproval: p.requireApproval } : {}),
    });
    if (p.workspaceName !== undefined) workspace.setWorkspaceName(p.workspaceName);
    if (host && host.running && workspace.data.settings.port !== before) {
      await host.stop();
      await startHost();
    }
    sendHostStatus();
    return hostStatus();
  });
  handle('host:createInvite', (role) => {
    if (!host || !host.running) throw new Error('Aktiviere zuerst den Host-Modus.');
    const inv = workspace.createInvite(role === 'viewer' ? 'viewer' : 'editor', config.INVITE_TTL_MS);
    const port = workspace.data.settings.port;
    const fingerprint = localState.hostCert.fingerprint;
    const addresses = lanAddresses();
    const codes = (addresses.length ? addresses : [{ address: '127.0.0.1', iface: 'lokal' }]).map((a) => ({
      address: a.address,
      iface: a.iface,
      code: buildConnectionString({ host: a.address, port, fingerprint, invite: inv.token, name: workspace.data.name }),
    }));
    sendHostStatus();
    return { codes, role: inv.role, expiresAt: inv.expiresAt };
  });
  handle('host:revokeInvite', (id) => { workspace.revokeInvite(str(id, 20)); sendHostStatus(); return true; });
  handle('host:updateDevice', (id, patch) => {
    workspace.updateDevice(id, patch);
    if (host) host.resync(id);
    sendHostStatus();
    return true;
  });
  handle('host:removeDevice', (id) => {
    if (host) host.disconnectDevice(id);
    workspace.removeDevice(id);
    sendHostStatus();
    return true;
  });
  handle('host:respondJoin', (reqId, accept) => {
    const p = pendingJoins.get(str(reqId, 40));
    if (p) p.finish(accept === true);
    return true;
  });
  handle('host:copy', (text) => { clipboard.writeText(str(text, 2000)); return true; });

  // ----- Client-Verbindungen
  handle('conn:pair', async (code, userName) => {
    const name = str(userName, 60).trim();
    if (!name) throw new Error('Bitte gib deinen Namen an.');
    const profile = await pair({
      connectionString: str(code, 600),
      userName: name,
      deviceName: os.hostname().slice(0, 60) || 'Gerät',
      onPending: () => send('conn:pending'),
    });
    localState.connections.push(profile);
    localStore.saveNow(localState);
    startRemote(profile);
    send('ws:list', workspaceList());
    return { id: profile.id, label: profile.label };
  });
  handle('conn:update', (id, patch) => {
    const profile = localState.connections.find((c) => c.id === id);
    if (!profile) throw new Error('Verbindung nicht gefunden');
    if (patch.host !== undefined) {
      if (!validHost(patch.host)) throw new Error('Adresse ungültig');
      profile.host = patch.host;
    }
    if (patch.port !== undefined) {
      if (!Number.isInteger(patch.port) || patch.port < 1 || patch.port > 65535) throw new Error('Port ungültig');
      profile.port = patch.port;
    }
    if (patch.label !== undefined) profile.label = str(patch.label, 80) || profile.label;
    localStore.saveNow(localState);
    const r = remotes.get(id);
    if (r) { r.stop(); remotes.delete(id); }
    startRemote(profile);
    send('ws:list', workspaceList());
    return true;
  });
  handle('conn:remove', (id) => {
    const r = remotes.get(id);
    if (r) { r.stop(); remotes.delete(id); }
    localState.connections = localState.connections.filter((c) => c.id !== id);
    localStore.saveNow(localState);
    send('ws:list', workspaceList());
    return true;
  });
  handle('conn:reconnect', (id) => {
    const r = remotes.get(id);
    if (r) r.reconnectNow();
    return true;
  });

  // ----- Sicherung
  handle('backup:export', async (password) => {
    const day = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(win, {
      title: 'Verschlüsselte Sicherung speichern',
      defaultPath: path.join(app.getPath('documents'), `Planwerk-Sicherung-${day}.planwerk`),
      filters: [{ name: 'Planwerk-Sicherung', extensions: ['planwerk'] }],
    });
    if (res.canceled || !res.filePath) return null;
    workspaceStore.flush();
    const { invites, ...ws } = workspace.data;
    const payload = { kind: 'planwerk-backup', version: 1, exportedAt: Date.now(), workspace: { ...ws, invites: {} }, hostCert: localState.hostCert };
    writeAtomic(res.filePath, exportEncrypt(payload, str(password, 500)));
    return res.filePath;
  });
  handle('backup:import', async (password) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Sicherung wiederherstellen',
      filters: [{ name: 'Planwerk-Sicherung', extensions: ['planwerk'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const buf = fs.readFileSync(res.filePaths[0]);
    if (buf.length > 512 * 1024 * 1024) throw new Error('Datei zu gross');
    const payload = exportDecrypt(buf, str(password, 500));
    if (!payload || payload.kind !== 'planwerk-backup' || !payload.workspace || !payload.workspace.projects) {
      throw new Error('Die Datei enthält keine gültige Sicherung.');
    }
    const confirm = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Abbrechen', 'Wiederherstellen'],
      defaultId: 0,
      cancelId: 0,
      title: 'Sicherung wiederherstellen',
      message: 'Aktuelle Daten durch die Sicherung ersetzen?',
      detail: 'Der aktuelle Stand wird vorher automatisch im Ordner «backups» abgelegt.',
    });
    if (confirm.response !== 1) return null;
    workspaceStore.flush();
    fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
    fs.copyFileSync(path.join(DATA_DIR, 'workspace.sbx'), path.join(DATA_DIR, 'backups', `vor-wiederherstellung-${Date.now()}.sbx`));
    const wasRunning = host && host.running;
    if (wasRunning) await stopHost({ remember: false });
    workspace.data = repairWorkspace(payload.workspace);
    if (payload.hostCert && payload.hostCert.key && payload.hostCert.cert) localState.hostCert = payload.hostCert;
    workspaceStore.saveNow(workspace.data);
    localStore.saveNow(localState);
    if (wasRunning) await startHost();
    send('ws:reset');
    return res.filePaths[0];
  });
  handle('backup:openFolder', () => shell.openPath(DATA_DIR));

  // ----- Updates
  handle('update:state', () => updater.state);
  handle('update:check', () => updater.check());
  handle('update:install', () => {
    if (updater.install({ relaunch: true })) {
      quitting = true;
      setTimeout(() => app.quit(), 300);
      return true;
    }
    return false;
  });

  handle('shell:open', (url) => { openExternalSafe(str(url, 2000)); return true; });
}

// ------------------------------------------------------------------ Updates --
function initUpdater() {
  const updaterSession = session.fromPartition('sphere-updater', { cache: false });
  updaterSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  updater = new Updater({
    repo: config.UPDATE_REPO,
    currentVersion: app.getVersion(),
    publicKeyPem: UPDATE_KEY,
    workDir: path.join(app.getPath('temp'), 'planwerk-update'),
    exePath: PORTABLE_FILE,
    fetchImpl: (url, init) => updaterSession.fetch(url, init),
  });
  updater.on('state', (s) => send('update:state', s));
  const auto = () => { if (localState.ui.autoUpdate !== false) updater.check(); };
  setTimeout(auto, 10000);
  setInterval(auto, config.UPDATE_INTERVAL_MS);
}

/**
 * Entfernt die «Aus dem Internet heruntergeladen»-Markierung (Zone.Identifier)
 * von der eigenen portablen .exe. Windows SmartScreen fragt so nur beim allerersten
 * Start nach einem Browser-Download nach – danach nie wieder. Entspricht dem
 * Häkchen «Zulassen» in den Dateieigenschaften. Updates haben diese Markierung nie.
 */
function clearMarkOfTheWeb() {
  if (process.platform !== 'win32' || !PORTABLE_FILE) return;
  try { fs.unlinkSync(`${PORTABLE_FILE}:Zone.Identifier`); } catch { /* keine Markierung vorhanden */ }
}

// ---------------------------------------------------------------- Lebenszyklus --
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  clearMarkOfTheWeb();
  try {
    initData();
  } catch (e) {
    const r = dialog.showMessageBoxSync({
      type: 'error',
      title: 'Planwerk',
      message: 'Die Daten konnten nicht entschlüsselt werden.',
      detail: `${e.message}\n\nDas passiert, wenn der Datenordner von einem anderen Windows-Konto oder PC stammt. Nutze dort «Sicherung exportieren» und hier «Sicherung wiederherstellen».\n\nDatenordner: ${DATA_DIR}`,
      buttons: ['Beenden', 'Neu beginnen (alte Daten beiseitelegen)'],
      defaultId: 0,
      cancelId: 0,
    });
    if (r === 1) {
      fs.renameSync(DATA_DIR, `${DATA_DIR}-alt-${Date.now()}`);
      initData();
    } else {
      app.exit(1);
      return;
    }
  }
  hardenSessions();
  registerIpc();
  initUpdater();
  createWindow();
  for (const profile of localState.connections) startRemote(profile);
  if (workspace.data.settings.hostEnabled) {
    startHost().catch((e) => hostEvent({ type: 'error', message: e.message }));
  }
  powerMonitor.on('resume', () => { for (const r of remotes.values()) r.reconnectNow(); });
});

app.on('window-all-closed', () => {
  if (!(host && host.running && tray)) app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  try { workspaceStore && workspaceStore.flush(); } catch (e) { console.error(e); }
  try { localStore && localStore.flush(); } catch (e) { console.error(e); }
  for (const r of remotes.values()) r.stop();
  if (host) host.stop();
  // Heruntergeladenes Update beim Beenden still installieren.
  if (updater && updater.state.status === 'ready' && localState.ui.autoUpdate !== false) {
    updater.install({ relaunch: false });
  }
});
