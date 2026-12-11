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
 *  - Daten verschlüsselt (AES-256-GCM), Schlüssel durch Windows (DPAPI) geschützt,
 *    zusätzlich mit einem Wiederherstellungsschlüssel wiederherstellbar
 *    (gemeinsamer Tresor-Kern vendor/sphere-core/electron/vault, Formate unverändert)
 *  - Verbund mit den anderen Sphere-Apps (vendor/sphere-core/electron/suite): Links öffnen
 *    nur vorausgefüllte Dialoge, gestartet werden nur geprüfte Programme
 */
const {
  app, BrowserWindow, ipcMain, session, shell, protocol, dialog, safeStorage,
  Notification, Menu, Tray, nativeImage, powerMonitor, clipboard, screen,
} = require('electron');
const config = require('./config');
const upd = require('../vendor/sphere-core/electron/update/index.cjs');

// Update-Helfer der portablen Version: dieselbe Planwerk.exe, gestartet mit
// «--planwerk-update-helfer=<Auftrag>». Er tauscht nach dem Beenden die .exe
// aus und startet Planwerk neu – ohne Fenster, ohne Daten, ohne Einzelinstanz-
// Sperre (die alte Instanz läuft beim Start noch). Darum ganz am Anfang, bevor
// irgendetwas Daten, Fenster oder Pfade anfasst. Er beendet sich selbst.
if (upd.runHelperModeIfRequested(app, { appId: config.UPDATE_APP_ID })) return;

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { SecureStore } = require('./secure-file');
const { Workspace, createWorkspaceData, repairWorkspace, OpError, noteView } = require('./model');
const { WorkspaceStorage, readBundle, readBundleHeader, readFolder } = require('./storage');
const { BlobStore } = require('./blobs');
const keys = require('./keys');
const { NoteDocs } = require('./notedocs');
const { HostServer } = require('./host');
const { RemoteWorkspace, pair } = require('./client');
const { RemoteCache } = require('./remote-cache');
const { generateHostCertificate, lanAddresses, buildConnectionString, fpShort, validHost } = require('./net-util');
const { Updater, cleanupRules } = require('./updater');
const { writeExport, readExport } = require('./export');
const attachments = require('./attachments');
const { Integrations } = require('./integrations');
const { intentsFromArgv, findTask, terminWerte } = require('./verbund');
const { createKeyStore } = require('./schluessel');
const { builtinList } = require('./templates');
const { blobRefs, yDocToJson } = require('./ydoc');
const UPDATE_KEY = require('./update-key');
const V = require('../vendor/sphere-core/electron/vault/index.cjs');
const vb = require('../vendor/sphere-core/electron/suite/index.cjs');
const { windowColors } = require('../vendor/sphere-core/design/tokens.cjs');
// Personalisierung (Kern Design 1.2): ES-Modul, wird beim Start geladen (app.whenReady)
let darstellungKern = null;

// ------------------------------------------------------------ Start-Setup --
app.setAppUserModelId(config.APP_ID);
const UNINSTALLER = 'Uninstall Planwerk.exe';
// Variante nur über den Update-Kern (detectMode): «portabel» nur, wenn Planwerk wirklich aus seiner eigenen
// portablen Hülle läuft. Ein geerbtes PORTABLE_EXECUTABLE_FILE (eine andere portable App hat Planwerk gestartet)
// zählt nicht – sonst hielte sich die installierte Version für portabel mit dem Pfad der anderen App.
const MODE = upd.detectMode({ isPackaged: app.isPackaged, uninstaller: UNINSTALLER });
// Microsoft Store (MSIX, docs/store.md im Kern): eigene Variante – Updates nur über den Store, kein eigener Autostart.
const VARIANT = MODE.kind === 'store' ? 'store' : MODE.mode === 'portable' ? 'portable' : MODE.mode === 'installer' ? 'installed' : 'dev';
const EXE_PATH = VARIANT === 'dev' || VARIANT === 'store' ? null : MODE.target;
const PORTABLE_FILE = VARIANT === 'portable' ? MODE.target : null;
const PORTABLE_DIR = PORTABLE_FILE ? path.dirname(PORTABLE_FILE) : null;
const ARGS = process.argv.slice(1);
const SELFTEST = ARGS.includes('--selftest') ? ARGS[ARGS.indexOf('--selftest') + 1] || '' : null;
// Update-Test aus der echten App (nur Build-Server): «--sphere-update-test=<datei>» wirkt nur zusammen
// mit der Umgebungsvariable SPHERE_UPDATE_TEST_OUT. Legt die Datei als geladenes Update bereit und
// beendet sich wie bei «Jetzt neu starten» – mit leerem Temp-Ordner, nie mit echten Daten.
const UPDATE_TEST = SELFTEST === null ? upd.updateTestRequest() : null;
// Windows-Test des Verbunds (nur Build-Server, nur gepackt): PLANWERK_VERBUND_TEST_OUT=<…\ergebnis.json>. Planwerk
// startet unsichtbar mit leerem Datenordner neben der Ergebnisdatei (nie mit echten Daten, ohne Update-Prüfung),
// meldet sich im Verbund an (Anmeldedatei, Link-Protokoll) und schreibt das Ergebnis sowie jede empfangene Absicht
// dorthin. PLANWERK_VERBUND_TEST_STARTEN=<App-ID>: diese App über den Verbund starten (Rückfragen werden abgelehnt
// und nur vermerkt). Legt der Test die Datei «beenden» neben die Ergebnisdatei, beendet sich Planwerk wie über
// «Beenden» im Infobereich (Fenster verborgen). Andere Apps bekommen diese Variablen nie (der Verbund entfernt
// PLANWERK_* beim Starten).
const VERBUND_TEST = (() => {
  const out = process.env.PLANWERK_VERBUND_TEST_OUT;
  if (SELFTEST !== null || UPDATE_TEST || !app.isPackaged || typeof out !== 'string' || !path.isAbsolute(out)) return null;
  return { out, dir: path.join(path.dirname(out), 'planwerk-verbund-test'), starten: process.env.PLANWERK_VERBUND_TEST_STARTEN || null };
})();
let AUTOSTART = ARGS.includes('--autostart');

app.setPath('userData', UPDATE_TEST
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'planwerk-update-test-'))
  : VERBUND_TEST ? VERBUND_TEST.dir : path.join(app.getPath('appData'), 'Planwerk'));
const APPDATA_DATA_DIR = path.join(app.getPath('userData'), 'data');
// Ab 1.5.0 liegen die Daten im Benutzerordner %USERPROFILE%\.sphere-interactive\Planwerk\data – gleich für die
// installierte und die Store-Version, beim Deinstallieren der Store-Version nicht weg (dort wäre %APPDATA% privat).
// Beim ersten Start einmal aus %APPDATA%\Planwerk\data übernommen: kopiert, jede Datei geprüft, Original bleibt.
// Klappt das nicht, arbeitet Planwerk diese Sitzung am bisherigen Ort weiter (DATEN_UMZUG.fehler → Hinweis).
let DATEN_UMZUG = { status: 'test', neu: false };
const STANDARD_DATA_DIR = (() => {
  if (SELFTEST !== null || UPDATE_TEST || VERBUND_TEST) return APPDATA_DATA_DIR;
  DATEN_UMZUG = vb.datenOrdnerBereitstellenSync({ name: 'Planwerk', von: app.getPath('userData'), eintraege: ['data'] });
  return DATEN_UMZUG.neu ? path.join(DATEN_UMZUG.ordner, 'data') : APPDATA_DATA_DIR;
})();
const APP_STATE_FILE = path.join(app.getPath('userData'), 'app-state.json');
const readAppState = () => { try { return JSON.parse(fs.readFileSync(APP_STATE_FILE, 'utf8')); } catch { return {}; } };
const writeAppState = (s) => { try { fs.mkdirSync(path.dirname(APP_STATE_FILE), { recursive: true }); fs.writeFileSync(APP_STATE_FILE, JSON.stringify(s, null, 2)); } catch { /* egal */ } };
const hasData = (dir) => fs.existsSync(path.join(dir, 'core.sbx')) || fs.existsSync(path.join(dir, 'workspace.sbx'));

/**
 * Speicherort der (verschlüsselten) Daten.
 * Portabel mit Ordner «Planwerk-Daten» neben der .exe: dort, pro PC und
 * Windows-Konto ein eigener Unterordner (sicher für Synology Drive/OneDrive).
 * Installiert: der zuletzt benutzte Datenordner (z. B. von der portablen
 * Version), sonst der Standard-Ordner (STANDARD_DATA_DIR).
 */
const DATA_DIR = (() => {
  if (SELFTEST !== null) return path.join(os.tmpdir(), `planwerk-selbsttest-${process.pid}`);
  if (UPDATE_TEST || VERBUND_TEST) return path.join(app.getPath('userData'), 'data');
  const state = readAppState();
  const base = PORTABLE_DIR && path.join(PORTABLE_DIR, 'Planwerk-Daten');
  let dir = STANDARD_DATA_DIR;
  if (base && fs.existsSync(base)) {
    const device = `${os.hostname()}-${os.userInfo().username}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
    dir = path.join(base, device);
    try {
      // Bisherige Daten aus %APPDATA% einmalig übernehmen (Original bleibt als Sicherung).
      if (!hasData(dir) && hasData(STANDARD_DATA_DIR)) fs.cpSync(STANDARD_DATA_DIR, dir, { recursive: true, errorOnExist: false });
    } catch { /* dann eben frisch beginnen */ }
  } else if ((VARIANT === 'installed' || VARIANT === 'store') && state.dataDir && !hasData(STANDARD_DATA_DIR) && hasData(state.dataDir)) {
    dir = state.dataDir;
  }
  if (state.dataDir !== dir || state.variant !== VARIANT) writeAppState({ ...state, dataDir: dir, variant: VARIANT, exe: EXE_PATH });
  return dir;
})();
const RENDERER_DIR = path.join(__dirname, '..', 'dist', 'renderer');
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.png');

if (SELFTEST === null && !UPDATE_TEST && !app.requestSingleInstanceLock()) {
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
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/;

// ------------------------------------------------------------------ Zustand --
let win = null;
let tray = null;
let quitting = false;
let keyInfo = null;
let locked = null; // Wiederherstellungs-Modus: Daten noch nicht entsperrt
let workspace = null;
let storage = null;
let blobs = null;
let notes = null;
let localStore = null;
let localState = null;
let host = null;
let updater = null;
let updateCore = null;
// Beenden: erst alles speichern, dann (falls bereit) das Update einspielen, dann wirklich beenden.
let quitPromise = null;
let quitReady = false;
let quitExplicit = false; // vom Benutzer ausgelöst (Menü, Knopf, letztes Fenster zu) – nicht von Windows
let quitForce = false; // «Jetzt neu starten»: Update auch ohne Automatik einspielen
let pendingRelaunch = false;
let relaunchArgs = [];
let sessionEnding = false; // Windows fährt herunter / meldet ab → kein Update einspielen
let integrations = null;
let pendingRecovery = null;
let servicesStarted = false;
let verbund = null; // Verbund der Sphere-Apps (App-Leiste, Links, «Termin in Zenit»)
let startupDone = false;
const startupArgv = [];
const remotes = new Map();
const pendingJoins = new Map();
const hostLog = [];
// Absichten aus Links und dem Infobereich – höchstens 10 warten, gleiche innert 3 s nur einmal (Schutz vor Fluten)
const intents = new vb.AbsichtenPuffer();

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
};

// ---------------------------------------------------- Schlüssel & Speicher --
const RECOVERY_FILE = () => path.join(DATA_DIR, 'key-recovery.json');

function readRecoveryWrap(dir = DATA_DIR) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'key-recovery.json'), 'utf8')); } catch { return null; }
}

// Datenschlüssel (key.bin mit Windows-Schutz, sonst key.raw) über den Tresor-Kern – Format wie bis Planwerk 1.2
const keyStore = createKeyStore({ dir: DATA_DIR, safeStorage, hasData });
const loadKey = () => keyStore.loadKey();
const storeKey = (key) => keyStore.storeKey(key);
const deviceProtection = () => keyStore.deviceProtection();

function defaultLocal() {
  return {
    connections: [],
    hostCert: null,
    integrations: {},
    ui: {
      theme: 'dark', autoUpdate: true, onboarded: false, bounds: null, trayHint: false,
      autostart: false, autostartHidden: true, images: { autoCompress: true, maxPx: 2560 }, elektro: true, recoveryHint: 0,
    },
  };
}

function saveLocal() { localStore.saveSoon(localState); }

/** Bilder aus Planwerk 1.0 (direkt im Text) in die verschlüsselte Dateiablage verschieben. */
function migrateLegacy(data, key) {
  repairWorkspace(data);
  const store = new BlobStore({ dir: path.join(DATA_DIR, 'blobs'), key, salt: data.blobSalt });
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'image' && node.attrs && typeof node.attrs.src === 'string') {
      const m = node.attrs.src.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/);
      node.attrs = m ? { blob: store.put(Buffer.from(m[2], 'base64'), m[1]), alt: node.attrs.alt || null } : { blob: null };
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  for (const n of Object.values(data.notes || {})) walk(n.doc);
}

async function initData() {
  keyInfo = await loadKey();
  storage = new WorkspaceStorage({ dir: DATA_DIR, key: keyInfo.key, recoveryWrap: () => readRecoveryWrap() });
  const { data } = await storage.load(() => createWorkspaceData(os.userInfo().username || 'Ich'), (d) => migrateLegacy(d, keyInfo.key));
  repairWorkspace(data);
  blobs = new BlobStore({ dir: path.join(DATA_DIR, 'blobs'), key: keyInfo.key, salt: data.blobSalt });
  localStore = new SecureStore({ file: path.join(DATA_DIR, 'local.sbx'), key: keyInfo.key, name: 'local' });
  localState = { ...defaultLocal(), ...localStore.load(defaultLocal) };
  localState.ui = { ...defaultLocal().ui, ...(localState.ui || {}) };
  localState.integrations ||= {};
  workspace = new Workspace(data, {
    onChange: onWorkspaceChange,
    isOnline: (id) => !!(host && host.isOnline(id)),
    hasBlob: (id) => blobs.has(id),
  });
  storage.data = workspace.data;
  storage.markCore();
  storage.flush();
  if (notes) notes.setWorkspace(workspace); else notes = new NoteDocs({ workspace });
  saveLocal();
  locked = null;
}

function onWorkspaceChange(aff) {
  storage.markAffected(aff);
  for (const id of aff.notes) if (!workspace.data.notes[id] && notes) notes.drop(id, 'deleted');
  const d = workspace.deltaFor(workspace.ownerActor(), aff);
  if (Object.values(d).some((v) => v !== undefined)) send('ws:delta', 'local', d);
  if (host && host.running) host.broadcast(aff);
  if (integrations && aff.projects.size) integrations.schedule();
}

// --------------------------------------------------------- Aufräumen -------
/** Dateien, auf die nichts mehr verweist, nach 30 Tagen löschen (länger als die Sicherungen). */
function blobGc() {
  if (!workspace || !blobs) return;
  const refs = workspace.attachmentRefs();
  for (const n of Object.values(workspace.data.notes)) for (const id of blobRefs(n.doc)) refs.add(id);
  if (notes) for (const [, e] of notes.entries) for (const id of blobRefs(yDocToJson(e.doc))) refs.add(id);
  const gcMap = workspace.data.blobGc || (workspace.data.blobGc = {});
  const now = Date.now();
  for (const id of blobs.list()) {
    if (refs.has(id)) { delete gcMap[id]; continue; }
    if (!gcMap[id]) gcMap[id] = now;
    else if (now - gcMap[id] > 30 * 24 * 60 * 60 * 1000) { blobs.delete(id); delete gcMap[id]; }
  }
  for (const id of Object.keys(gcMap)) if (!blobs.has(id)) delete gcMap[id];
  storage.markCore();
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
  if (!workspace) return null;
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
      notes,
      blobs,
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
  if (!workspace) return [];
  return [
    { id: 'local', kind: 'local', label: workspace.data.name, status: 'online' },
    ...[...remotes.values()].map((r) => ({
      id: r.profile.id, kind: 'remote', label: r.profile.label, hostName: r.profile.hostName,
      host: r.profile.host, port: r.profile.port, status: r.status, error: r.error,
      fingerprintShort: fpShort(r.profile.fingerprint), cachedAt: r.cachedAt, hasView: !!r.view,
    })),
  ];
}

function cacheFor(profile) {
  return new RemoteCache({ dir: path.join(DATA_DIR, 'cache', profile.id), key: keyInfo.key, connId: profile.id });
}

function startRemote(profile) {
  const r = new RemoteWorkspace(profile, { cache: cacheFor(profile) });
  r.on('status', () => send('ws:list', workspaceList()));
  r.on('snapshot', (view) => send('ws:snapshot', profile.id, view));
  r.on('delta', (d) => send('ws:delta', profile.id, d));
  r.on('revoked', () => send('ws:snapshot', profile.id, null));
  remotes.set(profile.id, r);
  r.start();
}

function remoteOf(wsId) {
  const r = remotes.get(str(wsId, 40));
  if (!r) throw new Error('Arbeitsbereich nicht gefunden');
  return r;
}

// ------------------------------------------------------------------ Fenster --
let startUebergabe = true; // Übergabe aus der eigenen Befehlszeile nur beim ersten Fenster
function createWindow({ show = true } = {}) {
  const b = (localState && localState.ui.bounds) || {};
  const theme = localState ? localState.ui.theme : 'dark';
  win = new BrowserWindow({
    width: b.width || 1440,
    height: b.height || 900,
    x: b.x, y: b.y,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: windowColors(theme === 'light' ? 'light' : 'dark', 'planwerk').backgroundColor,
    title: 'Planwerk',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayFor(theme),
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
  // Wechsel im gleichen Fenster: Lage der aufrufenden App vor dem ersten Zeigen übernehmen (nur beim ersten Fenster)
  const uebergabe = show && startUebergabe && verbund ? verbund.fensterUebernehmen(process.argv, { zeigen: false }) : false;
  startUebergabe = false;
  win.webContents.on('did-finish-load', zoomSetzen);
  win.loadURL('app://planwerk/index.html');
  win.once('ready-to-show', () => {
    if (!show) { ensureTray(); return; }
    if (b.maximized && !uebergabe) win.maximize();
    win.show();
  });
  const saveBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized() || !localState) return;
    localState.ui.bounds = { ...(win.isMaximized() ? localState.ui.bounds || {} : win.getBounds()), maximized: win.isMaximized() };
    saveLocal();
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('focus', () => win.flashFrame(false));
  // Windows fährt herunter oder meldet ab: dann nie ein Update einspielen (es würde evtl. mittendrin
  // abgebrochen) – ein bereitliegendes Update kommt beim nächsten Start.
  win.on('query-session-end', () => { sessionEnding = true; });
  win.on('session-end', () => { sessionEnding = true; });
  win.on('close', (e) => {
    // Als Host oder im Hintergrund-Modus weiterlaufen, statt die Verbindung zu kappen.
    const keep = (host && host.running && host.onlineCount() > 0) || (tray && localState && localState.ui.autostart && localState.ui.autostartHidden);
    if (!quitting && keep) {
      e.preventDefault();
      win.hide();
      ensureTray();
      if (!localState.ui.trayHint && Notification.isSupported()) {
        localState.ui.trayHint = true;
        saveLocal();
        new Notification({ title: 'Planwerk läuft weiter', body: 'Planwerk bleibt im Infobereich aktiv (Symbol unten rechts).' }).show();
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

function showWindow() {
  if (!win) createWindow();
  else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
}

/** Titelleiste (Fensterknöpfe oben rechts) in den Farben der Design-Grundlage, Höhe wie Planwerks Kopfzeile. */
function overlayFor(theme) {
  const c = windowColors(theme === 'light' ? 'light' : 'dark', 'planwerk').titleBarOverlay;
  return { color: c.color, symbolColor: c.symbolColor, height: knopfHoehe() };
}

/** Darstellung (Akzent, Dichte, Grösse) – immer geprüft; ohne Kern oder gesperrt: Standard. */
function darstellung() {
  const roh = localState && localState.ui ? localState.ui.darstellung : null;
  return darstellungKern ? darstellungKern.darstellungPruefen(roh) : { akzent: '', dichte: 'normal', groesse: 100 };
}

/** Höhe der Fensterknöpfe: zoomen nicht mit der Oberfläche (Kern Design 1.2.1). */
function knopfHoehe() {
  try {
    return darstellungKern ? darstellungKern.titelleisteHoehe(40, darstellung()) : 40;
  } catch {
    return 40;
  }
}

/** Grösse der Oberfläche = Zoom des Fensters. */
function zoomSetzen() {
  try {
    if (win && !win.isDestroyed() && darstellungKern) win.webContents.setZoomFactor(darstellungKern.zoomFaktor(darstellung()));
  } catch { /* nicht kritisch */ }
}

function ensureTray() {
  if (tray) return;
  const img = nativeImage.createFromPath(ICON_PATH);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }));
  tray.setToolTip('Planwerk');
  tray.on('click', showWindow);
  updateTray();
}
function updateTray() {
  if (!tray) return;
  const running = host && host.running;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Planwerk öffnen', click: showWindow },
    { label: 'Aufgabe erfassen…', click: () => { showWindow(); pushIntent({ type: 'quick-add' }); } },
    { type: 'separator' },
    { label: running ? `Host aktiv · ${host.onlineCount()} Gerät(e) verbunden` : 'Host inaktiv', enabled: false },
    { label: 'Host stoppen', enabled: !!running, click: () => stopHost() },
    { type: 'separator' },
    { label: 'Beenden', click: () => quitApp({ explicit: true }) },
  ]));
}

function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (['https:', 'http:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.toString());
  } catch { /* ungültige URL ignorieren */ }
}

/** Absichten aus Links (planwerk://…) an die Oberfläche geben – nie direkt ausführen. */
function pushIntent(intent) {
  if (!intent) return;
  if (intents.hinzufuegen(intent)) send('app:intent');
}

/**
 * Links aus einer Befehlszeile (erster Start, zweite Instanz, Protokoll «planwerk://» mit «--») als Absichten an die
 * Oberfläche – Prüfung über den Verbund (electron/verbund.js). Fehler ohne Link-Inhalt (der kann privat sein).
 */
function handleArgv(argv) {
  const { intents: list, fehler } = intentsFromArgv(argv);
  for (const f of fehler) console.warn('Link abgelehnt:', f.meldung);
  for (const i of list) pushIntent(i);
  if (VERBUND_TEST && list.length) verbundTestMelden({ absichten: list.map((i) => ({ type: i.type, title: i.title || null, taskId: i.taskId || null, source: i.source || null, due: i.due || null })) }, true);
  return list;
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

  const headers = (type) => ({
    'Content-Type': type,
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });

  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    if (u.host !== 'planwerk') return new Response('Not found', { status: 404 });
    let p = decodeURIComponent(u.pathname);
    // Bilder aus der verschlüsselten Ablage: /blob/<Arbeitsbereich>/<ID>
    const bm = p.match(/^\/blob\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{20,64})$/);
    if (bm) {
      try {
        if (!workspace) return new Response('Locked', { status: 423 });
        const b = bm[1] === 'local' ? blobs.get(bm[2]) : await remoteOf(bm[1]).getBlob(bm[2]);
        if (!IMAGE_MIME.test(b.mime)) return new Response('Forbidden', { status: 403 });
        return new Response(b.data, { headers: { ...headers(b.mime), 'Cache-Control': 'private, max-age=3600' } });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(RENDERER_DIR, p));
    if (!file.startsWith(RENDERER_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: headers(MIME[path.extname(file).toLowerCase()] || 'application/octet-stream') });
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
function handle(channel, fn, { whenLocked = false } = {}) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrusted(event)) return { ok: false, error: 'Nicht erlaubt' };
    if (locked && !whenLocked) return { ok: false, error: 'Daten sind gesperrt' };
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      if (!(e instanceof OpError) && !e.userFacing) console.error(channel, e);
      return { ok: false, error: e && e.message ? e.message : 'Unbekannter Fehler' };
    }
  });
}
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const bytes = (v, max) => {
  if (!(v instanceof Uint8Array) || v.length > max) throw new Error('Ungültige Daten');
  return v;
};
const userError = (msg) => Object.assign(new Error(msg), { userFacing: true });

function recoveryStatus() {
  const w = readRecoveryWrap();
  return { set: !!w && !!keyInfo && w.keyId === keys.keyId(keyInfo.key), createdAt: w ? w.createdAt : null };
}

function appInfo() {
  return {
    version: app.getVersion(),
    variant: VARIANT,
    portable: VARIANT === 'portable',
    exePath: EXE_PATH,
    dataDir: DATA_DIR,
    datenUmzug: DATEN_UMZUG.fehler ? { code: DATEN_UMZUG.fehler.code, meldung: DATEN_UMZUG.fehler.message, ordner: DATEN_UMZUG.ordner } : null,
    portableData: !!(PORTABLE_DIR && DATA_DIR.startsWith(PORTABLE_DIR)),
    keyProtected: keyInfo ? keyInfo.protected : false,
    platform: process.platform,
    repo: config.UPDATE_REPO,
    hostname: os.hostname(),
    locked,
    ui: { ...(localState ? localState.ui : defaultLocal().ui), darstellung: darstellung() },
    connections: localState ? localState.connections.length : 0,
    recovery: keyInfo && !locked ? recoveryStatus() : null,
    warnings: storage ? storage.warnings : [],
    siblingFolders: siblingDataFolders(),
  };
}

/** Datenordner anderer PCs im portablen Ordner «Planwerk-Daten» (für die Wiederherstellung). */
function siblingDataFolders() {
  const base = PORTABLE_DIR && path.join(PORTABLE_DIR, 'Planwerk-Daten');
  if (!base) return [];
  try {
    return fs.readdirSync(base)
      .map((d) => path.join(base, d))
      .filter((d) => d !== DATA_DIR && hasData(d) && fs.existsSync(path.join(d, 'key-recovery.json')))
      .map((d) => ({ path: d, name: path.basename(d) }));
  } catch { return []; }
}

function registerIpc() {
  handle('app:info', appInfo, { whenLocked: true });
  handle('app:intents', () => intents.nehmen());
  handle('ui:set', (patch) => {
    const allowed = ['theme', 'autoUpdate', 'onboarded', 'sidebar', 'hideDone', 'lastRoute', 'density', 'images', 'elektro', 'recoveryHint'];
    for (const k of Object.keys(patch || {})) if (allowed.includes(k)) localState.ui[k] = patch[k];
    // Personalisierung: nur geprüfte Werte (unbekannt → Standard), dann Zoom und Fensterknöpfe
    if (patch && typeof patch === 'object' && 'darstellung' in patch && darstellungKern) {
      const alt = darstellung();
      const p = patch.darstellung && typeof patch.darstellung === 'object' && !Array.isArray(patch.darstellung) ? patch.darstellung : {};
      const neu = { ...alt };
      for (const k of ['akzent', 'dichte', 'groesse']) if (k in p) neu[k] = p[k];
      localState.ui.darstellung = darstellungKern.darstellungPruefen(neu);
      zoomSetzen();
      if (win) { try { win.setTitleBarOverlay(overlayFor(localState.ui.theme)); } catch { /* nicht unterstützt */ } }
    }
    if (localState.ui.images && typeof localState.ui.images === 'object') {
      const im = localState.ui.images;
      localState.ui.images = { autoCompress: im.autoCompress !== false, maxPx: [1600, 1920, 2560, 4096].includes(im.maxPx) ? im.maxPx : 2560 };
    }
    if (patch && patch.theme && win) {
      try { win.setTitleBarOverlay(overlayFor(patch.theme)); } catch { /* nicht unterstützt */ }
    }
    saveLocal();
    return { ...localState.ui, darstellung: darstellung() };
  });
  handle('system:set', (patch) => {
    const p = patch || {};
    if (p.autostart !== undefined) localState.ui.autostart = p.autostart === true;
    if (p.autostartHidden !== undefined) localState.ui.autostartHidden = p.autostartHidden === true;
    applyAutostart();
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
    return remoteOf(wsId).op(op);
  });
  handle('templates:builtin', () => builtinList());

  // ----- Notizen (Echtzeit)
  handle('note:open', async (wsId, noteId) => {
    const nid = str(noteId, 40);
    if (wsId === 'local') {
      const note = workspace.data.notes[nid];
      if (!note) throw new Error('Notiz nicht gefunden');
      const state = notes.subscribe(nid, 'local', {
        update: (u) => send('note:update', 'local', nid, u),
        awareness: (u) => send('note:awareness', 'local', nid, u),
        reset: (why) => send('note:reset', 'local', nid, why),
      });
      return { state, live: true };
    }
    const r = remoteOf(wsId);
    const res = await r.openNote(nid, {
      update: (u) => send('note:update', r.profile.id, nid, u),
      state: (s) => send('note:update', r.profile.id, nid, s),
      awareness: (u) => send('note:awareness', r.profile.id, nid, u),
      reset: (why) => send('note:reset', r.profile.id, nid, why),
    });
    return res;
  });
  handle('note:close', (wsId, noteId) => {
    const nid = str(noteId, 40);
    if (wsId === 'local') notes.unsubscribe(nid, 'local');
    else { const r = remotes.get(str(wsId, 40)); if (r) r.closeNote(nid); }
    return true;
  });
  handle('note:update', (wsId, noteId, update) => {
    const nid = str(noteId, 40);
    const u = bytes(update, 2 * 1024 * 1024);
    if (wsId === 'local') {
      const r = notes.apply(nid, u, workspace.ownerActor(), 'local');
      if (!r.ok) throw userError(r.reason);
      return true;
    }
    remoteOf(wsId).noteUpdate(nid, u);
    return true;
  });
  handle('note:awareness', (wsId, noteId, update) => {
    const nid = str(noteId, 40);
    const u = bytes(update, 64 * 1024);
    if (wsId === 'local') notes.awareness(nid, u, 'local');
    else { const r = remotes.get(str(wsId, 40)); if (r) r.noteAwareness(nid, u); }
    return true;
  });

  // ----- Dateien (Bilder & Anhänge)
  handle('blob:put', async (wsId, data, mime) => {
    const buf = Buffer.from(bytes(data, 100 * 1024 * 1024));
    const m = /^[a-z0-9.+-]{1,60}\/[a-z0-9.+-]{1,80}$/i.test(str(mime, 150)) ? str(mime, 150).toLowerCase() : 'application/octet-stream';
    if (wsId === 'local') return blobs.put(buf, m);
    return remoteOf(wsId).putBlob(buf, m);
  });
  const getBlob = (wsId, id) => {
    if (!BlobStore.validId(id)) throw new Error('Datei ungültig');
    return wsId === 'local' ? blobs.get(id) : remoteOf(wsId).getBlob(id);
  };
  handle('attachment:open', async (wsId, a) => {
    const att = a || {};
    if (attachments.isDangerous(att.name)) {
      throw userError('Programme und Skripte werden aus Sicherheitsgründen nicht direkt geöffnet. Nutze «Speichern unter…», wenn du der Datei vertraust.');
    }
    const view = wsId === 'local' ? null : remoteOf(wsId).view;
    const myId = wsId === 'local' ? workspace.data.owner.id : (view && view.me ? view.me.id : null);
    const b = await getBlob(wsId, str(att.blob, 64));
    const file = attachments.writeTemp(b.data, str(att.name, 200), { foreign: att.addedBy !== myId });
    const err = await shell.openPath(file);
    if (err) throw userError(`Datei konnte nicht geöffnet werden: ${err}`);
    return true;
  });
  handle('attachment:save', async (wsId, a) => {
    const att = a || {};
    const name = attachments.safeName(str(att.name, 200));
    const res = await dialog.showSaveDialog(win, { title: 'Anhang speichern', defaultPath: path.join(app.getPath('downloads'), name) });
    if (res.canceled || !res.filePath) return null;
    const b = await getBlob(wsId, str(att.blob, 64));
    fs.writeFileSync(res.filePath, b.data);
    const view = wsId === 'local' ? null : remoteOf(wsId).view;
    const myId = wsId === 'local' ? workspace.data.owner.id : (view && view.me ? view.me.id : null);
    if (att.addedBy !== myId || attachments.isDangerous(name)) attachments.markFromInternet(res.filePath);
    return res.filePath;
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
    const profile = localState.connections.find((c) => c.id === id);
    if (profile) cacheFor(profile).wipe();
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

  // ----- Wiederherstellungsschlüssel
  handle('recovery:begin', () => {
    const { code, bytes: b } = keys.newRecoveryCode();
    pendingRecovery = { code, bytes: b, at: Date.now() };
    const positions = [];
    while (positions.length < 3) { const n = crypto.randomInt(8); if (!positions.includes(n)) positions.push(n); }
    pendingRecovery.positions = positions.sort((a, b2) => a - b2);
    return { code, positions: pendingRecovery.positions };
  });
  handle('recovery:copy', () => {
    if (!pendingRecovery) throw new Error('Kein Schlüssel offen');
    const code = pendingRecovery.code;
    clipboard.writeText(code);
    setTimeout(() => { if (clipboard.readText() === code) clipboard.clear(); }, 60 * 1000);
    return true;
  });
  handle('recovery:confirm', async (answers) => {
    if (!pendingRecovery || Date.now() - pendingRecovery.at > 30 * 60 * 1000) throw new Error('Bitte neu beginnen.');
    const list = Array.isArray(answers) ? answers : [];
    for (const n of pendingRecovery.positions) {
      const a = list.find((x) => x && x.pos === n);
      if (!a || !keys.groupMatches(pendingRecovery.code, n, String(a.value || '').slice(0, 20))) {
        throw userError(`Gruppe ${n + 1} stimmt nicht. Prüfe deine Notiz und versuche es nochmals.`);
      }
    }
    // Während das Einpacken läuft (scrypt, asynchron), kein zweiter Abschluss
    const pr = pendingRecovery;
    pendingRecovery = null;
    try {
      const wrap = await keys.wrapKey(keyInfo.key, pr.bytes);
      const old = readRecoveryWrap();
      if (old) fs.copyFileSync(RECOVERY_FILE(), path.join(DATA_DIR, `key-recovery-alt-${Date.now()}.json`));
      // Atomar mit Gegenprobe (Tresor-Kern): erst danach ersetzt die neue Datei die bisherige
      await V.writePlanwerkRecovery(DATA_DIR, wrap);
    } catch (e) {
      pendingRecovery = pr;
      throw e;
    }
    // Sofort eine Sicherung mit dem neuen Schlüssel ablegen
    storage.backupDaily(true);
    return recoveryStatus();
  });
  handle('recovery:cancel', () => { pendingRecovery = null; return true; });

  // ----- Wiederherstellen (anderer PC / Sicherung)
  handle('restore:pick', async (kind) => {
    let target;
    if (kind === 'folder') {
      const r = await dialog.showOpenDialog(win, { title: 'Datenordner des alten PCs wählen', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      target = r.filePaths[0];
    } else if (kind === 'sibling') {
      target = null;
    } else {
      const r = await dialog.showOpenDialog(win, { title: 'Sicherung wählen', filters: [{ name: 'Planwerk-Sicherung', extensions: ['sbk', 'planwerk'] }], properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return null;
      target = r.filePaths[0];
    }
    return describeRestoreSource(target);
  }, { whenLocked: true });
  handle('restore:describe', (p) => describeRestoreSource(str(p, 2000)), { whenLocked: true });
  handle('restore:run', async (p, secret) => {
    await restoreFrom(str(p, 2000), str(secret, 500));
    return true;
  }, { whenLocked: true });

  handle('recovery:unlock', async (code) => {
    if (!locked) return true;
    const wrap = readRecoveryWrap();
    if (!wrap) throw userError('In diesem Datenordner gibt es keinen Wiederherstellungsschlüssel.');
    const key = await keys.unwrapKey(wrap, str(code, 200));
    if (!locked) return true; // inzwischen schon entsperrt (zweiter Klick)
    await storeKey(key); // neu an dieses Windows-Konto gebunden – mit Gegenprobe
    await unlockAndStart();
    return true;
  }, { whenLocked: true });
  handle('recovery:fresh', async () => {
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Abbrechen', 'Neu beginnen'], defaultId: 0, cancelId: 0,
      title: 'Neu beginnen', message: 'Mit leeren Daten neu beginnen?',
      detail: `Der bisherige Datenordner wird nicht gelöscht, sondern umbenannt:\n${DATA_DIR}-alt-…\nMit dem Wiederherstellungsschlüssel kannst du ihn später noch öffnen.`,
    });
    if (r.response !== 1) return false;
    fs.renameSync(DATA_DIR, `${DATA_DIR}-alt-${Date.now()}`);
    await unlockAndStart();
    return true;
  }, { whenLocked: true });
  handle('app:quit', () => { quitApp({ explicit: true }); return true; }, { whenLocked: true });

  // ----- Sicherung (Passwort)
  handle('backup:export', async (password) => {
    const day = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(win, {
      title: 'Verschlüsselte Sicherung speichern',
      defaultPath: path.join(app.getPath('documents'), `Planwerk-Sicherung-${day}.planwerk`),
      filters: [{ name: 'Planwerk-Sicherung', extensions: ['planwerk'] }],
    });
    if (res.canceled || !res.filePath) return null;
    if (notes) notes.flushAll();
    storage.flush();
    const { invites, ...ws } = workspace.data;
    writeExport(res.filePath, { workspace: { ...ws, invites: {} }, hostCert: localState.hostCert }, blobs, str(password, 500));
    return res.filePath;
  });
  handle('backup:import', async (password) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Sicherung wiederherstellen',
      filters: [{ name: 'Planwerk-Sicherung', extensions: ['planwerk'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const incoming = [];
    const payload = await readExport(res.filePaths[0], str(password, 500), (id, data, mime) => incoming.push({ id, data, mime }));
    if (!payload || payload.kind !== 'planwerk-backup' || !payload.workspace || !payload.workspace.projects) {
      throw new Error('Die Datei enthält keine gültige Sicherung.');
    }
    const confirm = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Abbrechen', 'Wiederherstellen'], defaultId: 0, cancelId: 0,
      title: 'Sicherung wiederherstellen', message: 'Aktuelle Daten durch die Sicherung ersetzen?',
      detail: 'Der aktuelle Stand wird vorher automatisch als Sicherung abgelegt.',
    });
    if (confirm.response !== 1) return null;
    const data = payload.workspace;
    if (payload.version === 1) migrateLegacy(data, keyInfo.key);
    repairWorkspace(data);
    const store = new BlobStore({ dir: path.join(DATA_DIR, 'blobs'), key: keyInfo.key, salt: data.blobSalt });
    for (const b of incoming) store.put(b.data, b.mime, BlobStore.validId(b.id) ? b.id : null);
    await replaceWorkspace(data, payload.hostCert);
    return res.filePaths[0];
  });
  handle('backup:openFolder', () => shell.openPath(DATA_DIR));
  handle('backup:list', () => storage.listBackups().map((f) => ({ file: f, name: path.basename(f), size: fs.statSync(f).size })));

  // ----- Verknüpfungen
  handle('integrations:status', () => integrations.status());
  handle('integrations:enable', (kind, opts) => {
    const k = str(kind, 10);
    return integrations.enable(k, k === 'zenit' && opts ? { onlyMine: opts.onlyMine === true } : {});
  });
  handle('integrations:disable', (kind) => integrations.disable(str(kind, 10)));
  handle('integrations:renew', (kind) => integrations.renew(str(kind, 10)));
  handle('integrations:copyCode', (kind) => {
    const code = integrations.code(str(kind, 10));
    clipboard.writeText(code);
    setTimeout(() => { if (clipboard.readText() === code) clipboard.clear(); }, 2 * 60 * 1000);
    return true;
  });
  handle('integrations:orbitTimes', () => integrations.orbitTimes);
  handle('integrations:openFolder', () => { fs.mkdirSync(integrations.ordner, { recursive: true }); return shell.openPath(integrations.ordner); });

  // ----- Updates
  handle('update:state', () => (updater ? updater.state : null));
  handle('update:check', () => (updater ? updater.check() : null));
  handle('update:install', () => {
    if (!updater || updater.state.status !== 'ready') return false;
    // «Jetzt neu starten»: speichern, einspielen, neu starten. Nicht abwarten – die Oberfläche
    // bekäme sonst nie eine Antwort. Klappt der Start nicht, öffnet sich die bisherige Version wieder.
    quitApp({ explicit: true, relaunch: true, force: true });
    return true;
  });
  handle('update:dismissResult', () => (updater ? updater.dismissResult() : null));

  handle('shell:open', (url) => { openExternalSafe(str(url, 2000)); return true; });

  // ----- Verbund: Aufgabe → «Termin in Zenit» (Werte baut der Hauptprozess aus den eigenen Daten, Zenit fragt nach)
  handle('verbund:termin', async (wsId, projectId, taskId) => {
    if (!verbund) return { ok: false, grund: 'fehler', meldung: 'Die Verbindung zu den anderen Sphere-Apps ist nicht verfügbar.' };
    const data = wsId === 'local' ? (workspace && workspace.data) : (remotes.get(str(wsId, 40)) || {}).view;
    const found = findTask(data, str(projectId, 40), str(taskId, 40));
    if (!found) throw userError('Aufgabe nicht gefunden.');
    return verbund.senden('zenit', 'termin', terminWerte(found.task, found.project, { lokal: wsId === 'local' }));
  });
}

// ------------------------------------------------------- Wiederherstellung --
function describeRestoreSource(p) {
  if (!p) return null;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    if (!hasData(p)) throw userError('In diesem Ordner liegen keine Planwerk-Daten.');
    const wrap = readRecoveryWrap(p);
    if (!wrap) throw userError('Für diesen Datenordner wurde kein Wiederherstellungsschlüssel eingerichtet.');
    return { path: p, kind: 'folder', name: path.basename(p), needs: 'code', modified: st.mtimeMs };
  }
  if (p.toLowerCase().endsWith('.planwerk')) return { path: p, kind: 'export', name: path.basename(p), needs: 'password', modified: st.mtimeMs };
  const buf = Buffer.alloc(Math.min(st.size, 70 * 1024));
  const fd = fs.openSync(p, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
  const { header } = readBundleHeader(Buffer.concat([buf, Buffer.alloc(64)]));
  if (!header.recovery) throw userError('Diese Sicherung wurde ohne Wiederherstellungsschlüssel erstellt und lässt sich nur auf dem ursprünglichen PC öffnen.');
  return { path: p, kind: 'bundle', name: path.basename(p), needs: 'code', createdAt: header.createdAt, counts: header.counts, workspace: header.name };
}

/**
 * Stellt Daten aus einem fremden Datenordner oder einer Sicherung wieder her.
 * Der Schlüssel der Quelle wird übernommen – dadurch bleiben Bilder und
 * Anhänge ohne Umschlüsseln lesbar. Der bisherige Stand bleibt als Ordner
 * «…-vor-wiederherstellung-…» erhalten.
 */
async function restoreFrom(p, secret) {
  const src = describeRestoreSource(p);
  if (!src) throw new Error('Keine Quelle gewählt');
  if (src.kind === 'export') {
    if (locked) throw userError('Passwort-Sicherungen bitte nach dem Start unter «Daten & Sicherheit» wiederherstellen.');
    throw userError('Passwort-Sicherungen bitte über «Sicherung wiederherstellen» öffnen.');
  }
  let key;
  let data;
  let wrap;
  if (src.kind === 'folder') {
    wrap = readRecoveryWrap(p);
    key = await keys.unwrapKey(wrap, secret);
    data = readFolder(p, key);
  } else {
    const r = await readBundle(p, { unlock: (h) => { wrap = h.recovery; return keys.unwrapKey(h.recovery, secret); } });
    key = r.key;
    data = r.data;
  }
  const srcRoot = src.kind === 'folder' ? p : path.dirname(path.dirname(p));
  // Bisherigen Stand beiseitelegen (nichts wird gelöscht)
  for (const r of remotes.values()) r.stop();
  remotes.clear();
  if (host) { await host.stop(); host = null; }
  if (notes) notes.flushAll();
  if (storage) storage.flush();
  if (localStore) localStore.flush();
  const aside = `${DATA_DIR}-vor-wiederherstellung-${Date.now()}`;
  if (fs.existsSync(DATA_DIR)) fs.renameSync(DATA_DIR, aside);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Dateien (Bilder/Anhänge) der Quelle übernehmen – lag die Quelle im bisherigen Ordner, ist sie jetzt unter «aside»
  const rel = path.relative(DATA_DIR, srcRoot);
  const movedRoot = !rel.startsWith('..') && !path.isAbsolute(rel) ? path.join(aside, rel) : srcRoot;
  const srcBlobs = path.join(movedRoot, 'blobs');
  if (fs.existsSync(srcBlobs)) fs.cpSync(srcBlobs, path.join(DATA_DIR, 'blobs'), { recursive: true });
  // Lokale Einstellungen (Verbindungen, Host-Zertifikat) bleiben vom bisherigen Ordner
  if (fs.existsSync(path.join(aside, 'local.sbx')) && keyInfo) {
    try {
      const oldLocal = new SecureStore({ file: path.join(aside, 'local.sbx'), key: keyInfo.key, name: 'local' }).load(defaultLocal);
      new SecureStore({ file: path.join(DATA_DIR, 'local.sbx'), key, name: 'local' }).saveNow(oldLocal);
    } catch { /* dann eben Standard */ }
  }
  await storeKey(key);
  await V.writePlanwerkRecovery(DATA_DIR, wrap);
  const st = new WorkspaceStorage({ dir: DATA_DIR, key, recoveryWrap: () => wrap });
  st.data = repairWorkspace(data);
  st.writeAll();
  await unlockAndStart({ reload: true });
}

async function replaceWorkspace(data, hostCert) {
  if (notes) notes.flushAll();
  storage.backupDaily(true);
  const wasRunning = host && host.running;
  if (wasRunning) await stopHost({ remember: false });
  workspace.data = repairWorkspace(data);
  if (hostCert && hostCert.key && hostCert.cert) localState.hostCert = hostCert;
  blobs = new BlobStore({ dir: path.join(DATA_DIR, 'blobs'), key: keyInfo.key, salt: workspace.data.blobSalt });
  storage.replaceAll(workspace.data);
  notes.setWorkspace(workspace);
  if (host) { host.blobs = blobs; host.workspace = workspace; }
  localStore.saveNow(localState);
  if (wasRunning) await startHost();
  send('ws:reset');
}

async function unlockAndStart({ reload = true } = {}) {
  await initData();
  startServices();
  if (win && reload) win.webContents.reload();
}

// ------------------------------------------------------------------ Updates --
const UPDATE_DIR = () => path.join(app.getPath('temp'), 'planwerk-update');

/**
 * Gemeinsamer Update-Kern (vendor/sphere-core): spielt Updates ohne PowerShell ein,
 * merkt sich das Ergebnis (update-status.json) und räumt beim Start auf.
 */
function createUpdateCore() {
  return upd.createUpdateCore({
    appId: config.UPDATE_APP_ID,
    currentVersion: app.getVersion(),
    mode: VARIANT === 'dev' ? null : VARIANT, // 'portable' | 'installed' (= Installer)
    target: EXE_PATH,
    statusFile: path.join(app.getPath('userData'), upd.STATUS_FILE),
    cleanupRules: cleanupRules({ workDir: UPDATE_DIR(), variant: VARIANT, exePath: EXE_PATH }),
  });
}

/**
 * Zentrale, signierte App-Liste der Sphere-Apps (Verbund 1.2): neue Apps erscheinen in der App-Leiste ohne
 * Planwerk-Update. Nur mit automatischen Updates, nur GitHub, höchstens maxBytes; die Signatur prüft der Kern.
 */
const KATALOG_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
function katalogHolen() {
  const ses = session.fromPartition('sphere-updater', { cache: false });
  return vb
    .katalogAktualisieren({
      holen: async (url, { maxBytes }) => {
        const pruefe = (u) => {
          const h = new URL(u);
          if (h.protocol !== 'https:' || !KATALOG_HOSTS.includes(h.hostname)) throw new Error('Unerwartete Adresse');
        };
        pruefe(url);
        const r = await ses.fetch(url, { headers: { 'User-Agent': 'Planwerk', Accept: 'application/octet-stream' } });
        pruefe(r.url || url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (Number(r.headers.get('content-length') || 0) > maxBytes) throw new Error('Zu gross');
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length > maxBytes) throw new Error('Zu gross');
        return b;
      },
    })
    .catch(() => null);
}

function createUpdater(core) {
  const updaterSession = session.fromPartition('sphere-updater', { cache: false });
  updaterSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  const u = new Updater({
    repo: config.UPDATE_REPO,
    currentVersion: app.getVersion(),
    publicKeyPem: UPDATE_KEY,
    workDir: UPDATE_DIR(),
    stateFile: path.join(app.getPath('userData'), 'update-state.json'),
    variant: VARIANT,
    core,
    fetchImpl: (url, init) => updaterSession.fetch(url, init),
  });
  u.on('state', (s) => send('update:state', s));
  return u;
}

async function initUpdater() {
  if (VARIANT === 'store') {
    // Store-Version: Updates nur über den Microsoft Store – kein Updater, nur die zentrale App-Liste holen.
    updater = null;
    setTimeout(katalogHolen, 10000);
    setInterval(katalogHolen, config.UPDATE_INTERVAL_MS);
    return;
  }
  // Ein Problem mit Updates darf Planwerk nie am Starten hindern – dann gibt es eben nur Hinweise.
  try {
    updateCore = createUpdateCore();
  } catch (e) {
    console.error('Update-Kern:', e);
    updateCore = null;
  }
  updater = createUpdater(updateCore);
  let cleaned = Promise.resolve([]);
  try {
    // Ergebnis des letzten Updates (einmal) – vor dem ersten Fenster: wurde Planwerk unsichtbar im
    // Infobereich gestartet, startet es nach dem Update auch wieder so.
    const last = updateCore ? updateCore.evaluateLastUpdate() : null;
    if (last && Array.isArray(last.relaunchArgs) && last.relaunchArgs.includes('--autostart')) AUTOSTART = true;
    updater.restore(last);
    await updater.prepare(); // geprüftes Update von früher wieder bereitlegen – ohne neuen Download
    if (updateCore) cleaned = updateCore.cleanupDownloads().catch(() => []);
  } catch (e) {
    console.error('Updates:', e);
  }
  const auto = () => {
    if (localState && localState.ui.autoUpdate === false) return;
    katalogHolen();
    cleaned.then(() => updater.check());
  };
  setTimeout(auto, 10000);
  setInterval(auto, config.UPDATE_INTERVAL_MS);
}

/**
 * Liegt schon ein geprüftes Update bereit (z. B. weil der PC mit offenem
 * Planwerk heruntergefahren wurde), wird es jetzt eingespielt – bevor das
 * Fenster erscheint. Gibt true zurück, wenn Planwerk dafür beendet wird.
 */
function installPendingAtStart() {
  if (!updater || updater.state.status !== 'ready' || !localState || localState.ui.autoUpdate === false) return false;
  // Ist diese Version schon einmal gescheitert, nicht beim Start blockieren – dann nur noch beim Beenden.
  if (updater.state.failed && updater.state.failed.version === updater.state.version) return false;
  quitApp({ explicit: true, relaunch: true, args: AUTOSTART ? ['--autostart'] : [] });
  return true;
}

/** Build-Server: Einspielen aus der echten App heraus durchspielen (siehe UPDATE_TEST oben). */
async function runUpdateTest() {
  updateCore = createUpdateCore();
  updater = createUpdater(updateCore);
  const out = await upd.prepareUpdateTest(updateCore, UPDATE_TEST); // schreibt das Ergebnis fürs Prüfskript
  if (!out.ok || !updater.adoptStaged()) {
    app.exit(1);
    return;
  }
  await quitApp({ explicit: true, relaunch: true, force: true });
}

// ---------------------------------------------------------------- Beenden --
/**
 * Beendet Planwerk – immer über diesen Weg (auch «before-quit» landet hier):
 * zuerst alle Daten sichern, dann ein bereitliegendes Update einspielen und
 * erst danach wirklich beenden.
 */
function quitApp({ explicit = false, relaunch = false, force = false, args = null } = {}) {
  if (explicit) quitExplicit = true;
  if (relaunch) pendingRelaunch = true;
  if (force) quitForce = true;
  if (Array.isArray(args)) relaunchArgs = args;
  if (!quitPromise) quitPromise = doQuit();
  return quitPromise;
}

function saveAndStop() {
  try { if (notes) notes.flushAll(); } catch (e) { console.error(e); }
  try { if (storage) storage.verifyAll(); } catch (e) { console.error(e); }
  try { if (localStore) localStore.flush(); } catch (e) { console.error(e); }
  for (const r of remotes.values()) { try { r.stop(); } catch (e) { console.error(e); } }
  try { if (host) host.stop(); } catch (e) { console.error(e); }
  try { if (integrations) integrations.close(); } catch (e) { console.error(e); }
}

async function doQuit() {
  quitting = true;
  saveAndStop(); // synchron, bevor irgendetwas anderes passiert
  // Erst nach dem laufenden «before-quit» weitermachen: Ein app.quit() mitten darin setzt Electron danach
  // wieder auf «beendet nicht» zurück – Planwerk liefe dann ohne Fenster weiter.
  await new Promise((resolve) => setImmediate(resolve));
  let started = false;
  const ready = !!updater && updater.state.status === 'ready';
  const wanted = ready && (quitForce || (!!localState && localState.ui.autoUpdate !== false && updater.autoInstallAllowed()));
  // Nie beim Herunterfahren von Windows. Ohne Fenster (nur im Infobereich) lässt sich das nicht
  // erkennen – dann nur, wenn der Benutzer selbst beendet hat.
  const safeMoment = !sessionEnding && (quitExplicit || BrowserWindow.getAllWindows().length > 0);
  if (wanted && safeMoment) {
    for (const w of BrowserWindow.getAllWindows()) { try { w.hide(); } catch { /* egal */ } }
    try { if (tray) { tray.destroy(); tray = null; } } catch { /* egal */ }
    try {
      const r = await updater.install({ relaunch: pendingRelaunch, relaunchArgs });
      started = !!r.started;
      if (!started) console.warn('Update nicht gestartet:', r.error);
    } catch (e) {
      console.warn('Update nicht gestartet:', e.message);
    }
  }
  if (UPDATE_TEST && !started) {
    app.exit(1);
    return;
  }
  // «Jetzt neu starten» bzw. Einspielen beim Start: klappt der Start nicht, die bisherige Version wieder öffnen
  if (pendingRelaunch && !started) relaunchSelf();
  quitReady = true;
  app.quit();
}

function relaunchSelf() {
  try {
    if (PORTABLE_FILE) app.relaunch({ execPath: PORTABLE_FILE, args: relaunchArgs.slice() });
    else app.relaunch({ args: relaunchArgs.slice() });
  } catch { /* dann eben von Hand starten */ }
}

// ------------------------------------------------------- System-Funktionen --
function applyAutostart() {
  // Store-Version: Autostart nur über die Autostart-Aufgabe im Paket (Windows-Einstellungen → Apps → Autostart).
  if (VARIANT === 'dev' || VARIANT === 'store' || !EXE_PATH || process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({ openAtLogin: !!localState.ui.autostart, path: EXE_PATH, args: ['--autostart'] });
  } catch { /* nicht verfügbar */ }
}

// ------------------------------------------------------------------ Verbund --
/**
 * Verbund der Sphere-Apps (Kern vendor/sphere-core/electron/suite):
 *  - Anmeldung %LOCALAPPDATA%\Sphere Interactive\Apps\planwerk.json (nur gepackt): andere Apps finden Planwerk,
 *    sehen die Version und welche Links diese Version versteht (aufgabe, oeffnen).
 *  - Link-Protokoll «planwerk://» pro Benutzer mit «"<exe>" -- "%1"»: die installierte Version trägt sich immer
 *    ein, die portable nur, wenn kein anderes, noch vorhandenes Programm eingetragen ist.
 *  - App-Leiste (IPC-Kanäle des Kerns – die Oberfläche bekommt keine Pfade, Rückfragen zeigt der Hauptprozess).
 * Ein Fehler hier darf Planwerk nie am Starten hindern.
 */
function setupVerbund() {
  const own = vb.eigeneInstallation(MODE, { uninstaller: UNINSTALLER });
  try {
    verbund = vb.createVerbund({
      app: 'planwerk',
      version: app.getVersion(),
      exe: own.exe,
      art: own.art,
      datenOrdner: app.getPath('userData'),
      aktionen: ['aufgabe', 'oeffnen'],
      bestaetigen: VERBUND_TEST
        ? verbundTestRueckfrage
        : vb.electronBestaetigung({ dialog, fenster: () => (win && !win.isDestroyed() && win.isVisible() ? win : null) }),
      oeffneExtern: (url) => shell.openExternal(url),
      log: (m, x) => console.warn(m, x || ''), // nie Link-Inhalte
      // Wechsel im gleichen Fenster: Planwerk übernimmt Platz und Grösse der aufrufenden App bzw. versteckt sich beim
      // Wechsel über die Leiste (Umschalt+Klick: eigenes Fenster). Vorderes Fenster zu → wie «X» (als Host bzw. im
      // Hintergrund-Modus läuft Planwerk dann weiter wie bisher).
      fenster: () => win,
      fensterwechsel: !VERBUND_TEST,
      bildschirm: { getAllDisplays: () => screen.getAllDisplays() },
    });
    verbund.ipcEinrichten(ipcMain, { erlaubt: isTrusted });
  } catch (e) {
    console.error('Verbund:', e.message);
    verbund = null;
    return { own, anmeldung: null, protokoll: Promise.resolve(null) };
  }
  const anmeldung = verbund.anmelden();
  const protokoll = verbund.protokoll(app).catch((e) => ({ registriert: false, grund: e.message }));
  return { own, anmeldung, protokoll };
}

// Windows-Test des Verbunds (nur mit PLANWERK_VERBUND_TEST_OUT, siehe oben): Ergebnis in die Datei schreiben.
function verbundTestMelden(patch, append = false) {
  if (!VERBUND_TEST) return;
  try {
    let cur = {};
    try { cur = JSON.parse(fs.readFileSync(VERBUND_TEST.out, 'utf8')); } catch { /* neu */ }
    for (const [k, v] of Object.entries(patch)) cur[k] = append && Array.isArray(v) ? [...(Array.isArray(cur[k]) ? cur[k] : []), ...v] : v;
    const tmp = `${VERBUND_TEST.out}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cur, null, 2));
    fs.renameSync(tmp, VERBUND_TEST.out);
  } catch (e) {
    console.error('Verbund-Test:', e.message);
  }
}

// Im Test werden Rückfragen («an diesem Ort starten?») nur vermerkt und abgelehnt.
async function verbundTestRueckfrage({ app: id, exe, art }) {
  verbundTestMelden({ rueckfragen: [{ app: id, exe, art }] }, true);
  return false;
}

async function runVerbundTest(vs) {
  const r = {
    app: 'planwerk', version: app.getVersion(), variant: VARIANT, mode: MODE.mode, kind: MODE.kind, inherited: !!MODE.inherited,
    exe: EXE_PATH, art: vs.own.art, verbundExe: vs.own.exe, anmeldung: vs.anmeldung, protokoll: await vs.protokoll,
  };
  if (verbund && VERBUND_TEST.starten) {
    try { r.starten = await verbund.starten(VERBUND_TEST.starten); } catch (e) { r.starten = { ok: false, grund: 'ausnahme', meldung: e.message }; }
  }
  try {
    r.liste = verbund ? (await verbund.liste({ neu: true })).map((e) => ({ id: e.id, zustand: e.zustand, installierbar: e.installierbar, taste: e.taste })) : null;
  } catch (e) { r.liste = { fehler: e.message }; }
  r.bereit = true;
  verbundTestMelden(r);
  // Beenden wie «Beenden» im Infobereich (gleicher Weg: quitApp), sobald der Test die Datei «beenden» anlegt
  const stopFile = path.join(path.dirname(VERBUND_TEST.out), 'beenden');
  const watch = setInterval(() => {
    if (!fs.existsSync(stopFile)) return;
    clearInterval(watch);
    verbundTestMelden({ beenden: { at: Date.now(), fenster: BrowserWindow.getAllWindows().map((w) => w.isVisible()), infobereich: !!tray } });
    quitApp({ explicit: true });
  }, 250);
  watch.unref();
  // Notbremse: spätestens nach 5 Minuten beenden (der Test beendet Planwerk normalerweise selbst)
  setTimeout(() => quitApp({ explicit: true }), 5 * 60 * 1000).unref();
}

/**
 * Entfernt die «Aus dem Internet heruntergeladen»-Markierung (Zone.Identifier)
 * von der eigenen portablen .exe. Windows SmartScreen fragt so nur beim allerersten
 * Start nach einem Browser-Download nach – danach nie wieder. Entspricht dem
 * Häkchen «Zulassen» in den Dateieigenschaften. Updates haben diese Markierung nie.
 */
function clearMarkOfTheWeb() {
  if (process.platform !== 'win32' || !PORTABLE_FILE) return false;
  try { fs.unlinkSync(`${PORTABLE_FILE}:Zone.Identifier`); return true; } catch { return false; }
}

function startConnections() {
  for (const r of remotes.values()) r.stop();
  remotes.clear();
  for (const profile of localState.connections) startRemote(profile);
  if (host) { host.stop(); host = null; }
  if (workspace.data.settings.hostEnabled) {
    startHost().catch((e) => hostEvent({ type: 'error', message: e.message }));
  }
}

function startServices() {
  startConnections();
  if (servicesStarted) { if (integrations) integrations.writeNow(); return; }
  servicesStarted = true;
  integrations = new Integrations({
    getSettings: () => localState.integrations,
    saveSettings: (s) => { localState.integrations = s; localStore.saveNow(localState); },
    getData: () => (workspace ? workspace.data : null),
    onChange: (evt) => send('integrations:changed', evt),
  });
  integrations.writeNow();
  applyAutostart();
  // Sicherheitsnetz: regelmässig alles mit der Platte abgleichen
  setInterval(() => { try { storage.verifyAll(); } catch (e) { console.error(e); } }, 10 * 60 * 1000);
  setTimeout(() => { try { blobGc(); } catch (e) { console.error(e); } }, 2 * 60 * 1000);
  setInterval(() => { try { blobGc(); } catch (e) { console.error(e); } }, 24 * 60 * 60 * 1000);
  attachments.cleanupTemp();
}

// ---------------------------------------------------------------- Selbsttest --
async function runSelftest(outFile) {
  const result = {
    app: 'planwerk', version: app.getVersion(), variant: VARIANT, exe: EXE_PATH,
    mode: MODE.mode, kind: MODE.kind, inherited: !!MODE.inherited, checks: {}, ok: false,
  };
  const check = async (name, fn) => {
    try { result.checks[name] = { ok: true, ...(await fn() || {}) }; } catch (e) { result.checks[name] = { ok: false, error: e.message }; }
  };
  await check('markOfTheWeb', () => {
    const removed = clearMarkOfTheWeb();
    const still = PORTABLE_FILE ? fs.existsSync(`${PORTABLE_FILE}:Zone.Identifier`) : false;
    if (still) throw new Error('Markierung noch vorhanden');
    return { removed, portable: !!PORTABLE_FILE };
  });
  await check('datenordner', () => {
    // Ab 1.5.0: Standard-Datenordner im Benutzerordner (nie in AppData – im Store-Paket wäre er privat und beim
    // Deinstallieren weg). Der Selbsttest selbst arbeitet mit einem Temp-Ordner und zieht nichts um.
    const ordner = vb.appDatenOrdner('Planwerk');
    const appData = app.getPath('appData');
    if (ordner.toLowerCase().startsWith(appData.toLowerCase())) throw new Error(`Datenordner liegt in AppData: ${ordner}`);
    return { ordner };
  });
  await check('darstellung', () => {
    // Personalisierung (Kern Design 1.2.1): Modul im Paket, Werte geprüft, Fensterknöpfe 40 bei 100 %
    if (!darstellungKern || darstellungKern.AKZENTE.length !== 10) throw new Error('darstellung.mjs fehlt');
    const d = darstellung();
    if (d.groesse !== 100 || knopfHoehe() !== 40) throw new Error('Standard stimmt nicht');
    if (darstellungKern.titelleisteHoehe(40, { groesse: 80 }) !== 32) throw new Error('titelleisteHoehe');
    return { werte: d, knopfHoehe: knopfHoehe() };
  });
  await check('dpapi', () => {
    if (process.platform === 'win32' && !safeStorage.isEncryptionAvailable()) throw new Error('DPAPI nicht verfügbar');
    if (!safeStorage.isEncryptionAvailable()) return { skipped: true };
    const k = crypto.randomBytes(32).toString('base64');
    if (safeStorage.decryptString(safeStorage.encryptString(k)) !== k) throw new Error('DPAPI-Rundlauf fehlgeschlagen');
    return {};
  });
  await check('tresor', async () => {
    // Schlüssel über den Tresor-Kern – und in beide Richtungen so, wie Planwerk bis 1.2 key.bin liest und schreibt
    // (safeStorage, synchrone Schnittstelle, Inhalt Base64). Wiederherstellungsschlüssel einpacken und öffnen.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-selftest-key-'));
    try {
      const dev = await deviceProtection();
      if (process.platform === 'win32' && dev.kind !== 'sync') throw new Error(`Windows-Schutz nicht verfügbar (${dev.kind})`);
      const key = V.newDataKey();
      const w = await V.writePlanwerkKey(dir, key, dev);
      if (process.platform === 'win32' && !w.protected) throw new Error('key.bin ohne Windows-Schutz geschrieben');
      if (w.protected) {
        const alt = Buffer.from(safeStorage.decryptString(fs.readFileSync(path.join(dir, 'key.bin'))), 'base64');
        if (!alt.equals(key)) throw new Error('key.bin wäre für Planwerk 1.2 nicht lesbar');
        const key2 = crypto.randomBytes(32);
        fs.writeFileSync(path.join(dir, 'key.bin'), safeStorage.encryptString(key2.toString('base64')));
        const r = await V.readPlanwerkKey(dir, dev);
        if (!r || !r.protected || !r.key.equals(key2)) throw new Error('key.bin aus Planwerk 1.2 nicht lesbar');
      }
      const { code } = keys.newRecoveryCode();
      const wrap = await keys.wrapKey(key, code);
      if (!(await keys.unwrapKey(wrap, code)).equals(key)) throw new Error('Wiederherstellungsschlüssel');
      return { device: dev.kind, protected: w.protected, vault: V.VAULT_VERSION };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await check('storage', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-selftest-'));
    try {
      const key = crypto.randomBytes(32);
      const { code } = keys.newRecoveryCode();
      const wrap = await keys.wrapKey(key, code);
      const st = new WorkspaceStorage({ dir, key, recoveryWrap: () => wrap });
      const { data } = await st.load(() => createWorkspaceData('Test'));
      repairWorkspace(data);
      const bs = new BlobStore({ dir: path.join(dir, 'blobs'), key, salt: data.blobSalt });
      const id = bs.put(Buffer.from('Planwerk'), 'text/plain');
      if (bs.get(id).data.toString() !== 'Planwerk') throw new Error('Dateiablage');
      const bundle = st.backupDaily(true);
      if (!bundle) throw new Error('Sicherung nicht geschrieben');
      const back = await readBundle(bundle, { unlock: (h) => keys.unwrapKey(h.recovery, code) });
      if (Object.keys(back.data.projects).length < 2) throw new Error('Sicherung');
      return { files: fs.readdirSync(dir).length };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await check('update', () => {
    // Updates laufen über den gemeinsamen Kern (ohne PowerShell). Die portable .exe muss sich bei jedem
    // Start in einen eigenen Ordner entpacken (electron-builder: portable.unpackDirName: true), sonst
    // lehnt der Kern das Einspielen ab.
    if (VARIANT === 'store') return { skipped: true, variant: VARIANT, store: true }; // Updates über den Store
    if (VARIANT === 'dev' || process.platform !== 'win32') return { skipped: true, variant: VARIANT };
    const c = upd.createUpdateCore({ appId: config.UPDATE_APP_ID, currentVersion: app.getVersion(), mode: VARIANT, target: EXE_PATH });
    if (!c.supported()) throw new Error(`Automatische Updates werden hier nicht unterstützt (${VARIANT})`);
    const launchDir = path.dirname(process.execPath);
    if (VARIANT === 'portable' && !upd.isNsisLaunchDir(launchDir)) throw new Error(`Die portable .exe entpackt sich in einen festen Ordner (${launchDir}) – portable.unpackDirName: true fehlt`);
    return { mode: c.mode, core: upd.CORE_VERSION, launchDir };
  });
  await check('verbund', () => {
    // Katalog, Link-Prüfung (v2 und alte v1-Links) und die eigene Anmeldung – ohne etwas einzutragen.
    vb.katalogPruefen();
    const a = intentsFromArgv(['Planwerk.exe', '--', 'planwerk://aufgabe?v=2&titel=Selbsttest&quelle=mail', 'planwerk://oeffnen?aufgabe=t_1']).intents;
    if (a.length !== 2 || a[0].type !== 'task' || a[1].type !== 'open-task') throw new Error('Links werden nicht erkannt');
    const own = vb.eigeneInstallation(MODE, { uninstaller: UNINSTALLER });
    if (VARIANT === 'installed' && (own.art !== 'installer' || own.exe !== process.execPath)) throw new Error(`Anmeldung als ${own.art}`);
    if (VARIANT === 'portable' && (own.art !== 'portable' || own.exe !== PORTABLE_FILE)) throw new Error(`Anmeldung als ${own.art}`);
    if (VARIANT === 'store' && own.art !== 'store') throw new Error(`Anmeldung als ${own.art}`);
    const befehl = own.exe && process.platform === 'win32' ? vb.protokollBefehl(own.exe) : null;
    return { art: own.art, exe: own.exe, befehl, verbund: vb.VERBUND_VERSION };
  });
  if (process.env.PLANWERK_SELBSTTEST_DATEN === '1') {
    // Nur für den Build-Server (Update von einer älteren Version): den Datenordner dieses Kontos NUR LESEN –
    // Schlüssel (Windows-Schutz) und alle Dateien öffnen, nichts schreiben.
    await check('daten', async () => {
      const r = await V.readPlanwerkKey(APPDATA_DATA_DIR, await deviceProtection());
      if (!r) throw new Error('Kein Schlüssel im Datenordner');
      const data = readFolder(APPDATA_DATA_DIR, r.key);
      return { protected: r.protected, projects: Object.keys(data.projects || {}).length, notes: Object.keys(data.notes || {}).length };
    });
  }
  await check('renderer', () => {
    if (!fs.existsSync(path.join(RENDERER_DIR, 'index.html'))) throw new Error('Oberfläche fehlt');
    return {};
  });
  result.ok = Object.values(result.checks).every((c) => c.ok);
  try { if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2)); else console.log(JSON.stringify(result, null, 2)); } catch { /* egal */ }
  app.exit(result.ok ? 0 : 1);
}

// ---------------------------------------------------------------- Lebenszyklus --
// Zweite Instanz (Doppelklick, Link aus einer anderen App oder dem Browser): Fenster nach vorne, Links auswerten.
// Während des Starts (Daten werden noch geöffnet) erst danach – vorher gibt es weder Fenster noch Protokoll.
app.on('second-instance', (_e, argv) => {
  if (quitting) return; // Planwerk wird gerade beendet (evtl. für ein Update)
  if (!startupDone) {
    if (startupArgv.length < 10) startupArgv.push(Array.isArray(argv) ? argv.slice(0, 50) : []);
    return;
  }
  // Wechsel über die App-Leiste einer anderen Sphere-App: Lage übernehmen und zeigen (Kern), sonst nach vorne holen
  if (!VERBUND_TEST && !(verbund && win && !win.isDestroyed() && verbund.fensterUebernehmen(argv))) showWindow();
  handleArgv(argv);
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  try {
    darstellungKern = await import('../vendor/sphere-core/design/darstellung.mjs');
  } catch (e) {
    console.error('Darstellung:', e);
  }
  if (SELFTEST !== null) { await runSelftest(SELFTEST); return; }
  if (UPDATE_TEST) { await runUpdateTest(); return; }
  clearMarkOfTheWeb();
  try {
    await initData();
  } catch (e) {
    locked = { reason: e.code === 'KEY' ? 'key' : 'error', message: e.message, hasRecovery: !!readRecoveryWrap(), dataDir: DATA_DIR };
    if (e.code !== 'KEY') console.error(e);
  }
  hardenSessions();
  registerIpc();
  const vs = setupVerbund();
  if (!VERBUND_TEST) {
    await initUpdater();
    if (!locked && installPendingAtStart()) return;
  }
  handleArgv(process.argv);
  createWindow({ show: !VERBUND_TEST && (!(AUTOSTART && localState && localState.ui.autostartHidden) || !!locked) });
  if (!locked) startServices();
  startupDone = true;
  for (const argv of startupArgv.splice(0)) {
    if (!VERBUND_TEST) showWindow();
    handleArgv(argv);
  }
  powerMonitor.on('resume', () => { for (const r of remotes.values()) r.reconnectNow(); });
  if (VERBUND_TEST) await runVerbundTest(vs);
});

app.on('window-all-closed', () => {
  if (!(tray && ((host && host.running) || (localState && localState.ui.autostart)))) quitApp({ explicit: true });
});

// Jedes Beenden (Menü, Fenster, Windows) läuft über quitApp(): erst speichern, dann ggf. das Update
// einspielen, dann erst wirklich beenden (siehe doQuit).
app.on('before-quit', (e) => {
  if (quitReady) return;
  e.preventDefault();
  quitApp();
});
