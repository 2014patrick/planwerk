'use strict';
/**
 * Windows-Prüfungen im Release-Workflow, nach «npm run dist». Echt statt
 * simuliert – mit den gebauten Dateien, Windows PowerShell 5.1 und NTFS:
 *
 *  1. Portable .exe mit «aus dem Internet»-Markierung: Selbsttest läuft,
 *     Markierung ist danach weg (keine SmartScreen-Warnung mehr).
 *  2. Das Austausch-Skript aus Planwerk 1.0.1 tauscht die .exe gegen die neue
 *     Version, die danach startet. Zusätzlich (nur Information): Startet 1.0.1
 *     sein Skript so, dass es unter Windows überhaupt läuft?
 *  3. Update über Updater.install() wie in der App (Startskript → eigenständiger
 *     Prozess): gesperrte Datei → wartet und tauscht; gesperrte neue Datei →
 *     alte Version bleibt.
 *  4. Installer still: Installation, Verknüpfungen, Selbsttest «installiert».
 *  5. Update-Skript (installiert): Erfolg; falsche Version → Programmordner
 *     wird zurückkopiert und läuft wieder.
 *  6. Deinstallation still: Programm weg, Daten bleiben.
 *
 * Alle Pfade enthalten Leerzeichen und einen Umlaut, wie bei Patrick
 * («…\Software\Planwerk für mich\Planwerk.exe»).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');

if (process.platform !== 'win32') {
  console.log('Nur unter Windows.');
  process.exit(0);
}

const ROOT = path.resolve(__dirname, '..', '..');
const V = require(path.join(ROOT, 'package.json')).version;
const REL = path.join(ROOT, 'release');
const PORTABLE = path.join(REL, `Planwerk-${V}-portable.exe`);
const SETUP = path.join(REL, `Planwerk-Setup-${V}.exe`);
const BASE = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'Planwerk für mich');
const WORK = path.join(BASE, 'Downloads');
const LOG = path.join(os.tmpdir(), 'planwerk-update.log');
const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const UPDATER = path.join(ROOT, 'electron', 'updater.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readLog = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch { return ''; } };
const clearLog = () => fs.rmSync(LOG, { force: true });

async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(500);
  }
  throw new Error(`Zeitüberschreitung: ${what}\n--- Update-Protokoll ---\n${readLog()}`);
}

/** PID eines Prozesses, der schon beendet ist («die App hat sich beendet»). */
function exitedPid() {
  const r = spawnSync(process.execPath, ['-e', '0']);
  return r.pid;
}

/** Hält eine Datei exklusiv offen (wie ein Virenscanner) und meldet, sobald sie gesperrt ist. */
function lockFor(file, seconds) {
  const p = spawn(PS, ['-NoProfile', '-NonInteractive', '-Command',
    `$f = [System.IO.File]::Open($env:PW_LOCK, 'Open', 'Read', 'None'); [Console]::Out.WriteLine('gesperrt'); [Console]::Out.Flush(); Start-Sleep -Seconds ${seconds}; $f.Close()`],
  { env: { ...process.env, PW_LOCK: file }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  return new Promise((resolve, reject) => {
    p.stdout.once('data', () => resolve(p));
    p.once('exit', (code) => reject(new Error(`Sperre nicht gesetzt (Code ${code})`)));
  });
}

async function selftest(exe, label) {
  const out = path.join(BASE, `selbsttest-${label}.json`);
  fs.rmSync(out, { force: true });
  const r = spawnSync(exe, ['--selftest', out], { timeout: 240000, windowsHide: true });
  let res = null;
  const read = () => { try { res = JSON.parse(fs.readFileSync(out, 'utf8')); return true; } catch { return false; } };
  // Der portable Starter entpackt zuerst – Ergebnis notfalls kurz abwarten
  try { await waitFor(read, 60000, 'Ergebnis'); } catch {
    throw new Error(`Selbsttest «${label}»: kein Ergebnis (Code ${r.status}${r.error ? `, ${r.error.message}` : ''})`);
  }
  console.log(JSON.stringify(res, null, 2));
  assert.ok(res.ok, `Selbsttest «${label}» fehlgeschlagen`);
  assert.strictEqual(res.version, V, 'Version');
  return res;
}

/**
 * Wie die App beim Beenden: Updater.install() in einem eigenen Prozess, der
 * sich danach sofort beendet. Das Skript wartet auf genau diesen Prozess.
 */
function appInstall({ variant, exePath, source, version }) {
  const code = `
    const { Updater } = require(${JSON.stringify(UPDATER)});
    const u = new Updater({ repo: '2014patrick/planwerk', currentVersion: '0.0.1', publicKeyPem: '', fetchImpl: null,
      workDir: ${JSON.stringify(WORK)}, exePath: ${JSON.stringify(exePath)}, variant: ${JSON.stringify(variant)} });
    u.readyFile = ${JSON.stringify(source)};
    u.state.version = ${JSON.stringify(version)};
    if (!u.install({ relaunch: false })) { console.error('install() hat nicht gestartet:', u.state.error); process.exit(2); }
    console.log('install() gestartet');
  `;
  const r = spawnSync(process.execPath, ['-e', code], { stdio: 'inherit', timeout: 60000 });
  assert.strictEqual(r.status, 0, 'Updater.install()');
}

const results = [];
async function step(name, fn) {
  console.log(`\n▶ ${name}`);
  const t0 = Date.now();
  try {
    await fn();
    results.push([true, name]);
    console.log(`✔ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) {
    results.push([false, name]);
    console.log(`✖ ${name}\n${e.stack || e}`);
  }
}

(async () => {
  assert.ok(fs.existsSync(PORTABLE), `${PORTABLE} fehlt`);
  assert.ok(fs.existsSync(SETUP), `${SETUP} fehlt`);
  fs.rmSync(BASE, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });

  await step('Portable .exe mit Internet-Markierung', async () => {
    const dir = path.join(BASE, 'Portabel');
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, 'Planwerk.exe');
    fs.copyFileSync(PORTABLE, exe);
    fs.writeFileSync(`${exe}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://github.com/\r\n');
    assert.ok(fs.existsSync(`${exe}:Zone.Identifier`), 'Markierung gesetzt');
    const res = await selftest(exe, 'portabel');
    assert.strictEqual(res.variant, 'portable');
    assert.ok(!fs.existsSync(`${exe}:Zone.Identifier`), 'Markierung wurde nicht entfernt');
  });

  await step('Austausch-Skript aus Planwerk 1.0.1 (direkt gestartet)', async () => {
    const dir = path.join(BASE, 'Software 1.0.1');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    fs.writeFileSync(target, 'Planwerk 1.0.1');
    const source = path.join(WORK, `Planwerk-${V}.exe`);
    fs.copyFileSync(PORTABLE, source);
    clearLog();
    const r = spawnSync(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', path.join(__dirname, 'apply-update-1.0.1.ps1'), '-WaitPid', String(exitedPid()), '-Target', target, '-Source', source, '-Relaunch', '0'],
    { timeout: 180000, windowsHide: true });
    assert.strictEqual(r.status, 0, `PowerShell (Code ${r.status})`);
    assert.match(readLog(), /Update installiert/, readLog());
    assert.ok(!fs.existsSync(`${target}.old`), 'Sicherung aufgeräumt');
    const res = await selftest(target, 'nach-update-1.0.1');
    assert.strictEqual(res.variant, 'portable');
  });

  // Nur Information (kein Fehler): Planwerk 1.0.1 startet sein Skript mit
  // spawn(..., { detached: true, stdio: 'ignore', windowsHide: true }).
  // Läuft PowerShell so überhaupt? (Pfade ohne Umlaut, damit nur das zählt.)
  await step('Info: Update-Start wie in Planwerk 1.0.1', async () => {
    const dir = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'pw-101-start');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    const source = path.join(dir, 'neu.exe');
    fs.writeFileSync(target, 'ALT');
    fs.writeFileSync(source, 'NEU');
    const script = path.join(dir, 'apply-update.ps1');
    fs.copyFileSync(path.join(__dirname, 'apply-update-1.0.1.ps1'), script);
    clearLog();
    const code = `
      const { spawn } = require('child_process');
      const c = spawn(${JSON.stringify(PS)}, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-File', ${JSON.stringify(script)}, '-WaitPid', String(process.pid), '-Target', ${JSON.stringify(target)}, '-Source', ${JSON.stringify(source)}, '-Relaunch', '0'],
        { detached: true, stdio: 'ignore', windowsHide: true });
      c.unref();
    `;
    spawnSync(process.execPath, ['-e', code], { stdio: 'inherit', timeout: 60000 });
    try { await waitFor(() => /Update installiert|Fehler/.test(readLog()), 40000, '1.0.1-Start'); } catch { /* Ergebnis unten */ }
    const worked = /Update installiert/.test(readLog()) && fs.readFileSync(target, 'utf8') === 'NEU';
    console.log(`PW-INFO 1.0.1-Updater-Start unter Windows: ${worked ? 'FUNKTIONIERT' : 'FUNKTIONIERT NICHT – 1.0.x muss einmal von Hand aktualisiert werden'}`);
    console.log(`Protokoll: ${readLog() || '(leer)'}`);
  });

  await step('Update portabel: gesperrte Datei wird abgewartet', async () => {
    const dir = path.join(BASE, 'Gesperrt');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    fs.writeFileSync(target, 'ALT');
    const source = path.join(WORK, 'Planwerk-9.9.9.exe');
    fs.writeFileSync(source, 'NEU');
    clearLog();
    const locker = await lockFor(target, 6);
    const t0 = Date.now();
    appInstall({ variant: 'portable', exePath: target, source, version: '9.9.9' });
    await waitFor(() => /Update installiert|Fehler/.test(readLog()), 120000, 'Update-Skript');
    const waited = (Date.now() - t0) / 1000;
    assert.match(readLog(), /Update installiert/, readLog());
    assert.ok(waited >= 4, `hat nicht auf die Sperre gewartet (${waited} s)`);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'NEU');
    await waitFor(() => !fs.existsSync(source), 30000, 'Download aufräumen');
    await waitFor(() => !fs.existsSync(`${target}.old`), 30000, 'Sicherung aufräumen');
    locker.kill();
  });

  await step('Update portabel: Fehler → alte Version bleibt', async () => {
    const dir = path.join(BASE, 'Fehler');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    fs.writeFileSync(target, 'ALT');
    const source = path.join(WORK, 'Planwerk-9.9.8.exe');
    fs.writeFileSync(source, 'NEU');
    clearLog();
    const locker = await lockFor(source, 15); // neue Datei nicht lesbar
    appInstall({ variant: 'portable', exePath: target, source, version: '9.9.8' });
    await waitFor(() => /Fehler/.test(readLog()), 120000, 'Fehlermeldung im Protokoll');
    assert.match(readLog(), /stelle alte wieder her/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'ALT');
    assert.ok(!fs.existsSync(`${target}.old`));
    locker.kill();
  });

  const installDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'planwerk');
  const installedExe = path.join(installDir, 'Planwerk.exe');
  const dataMarker = path.join(process.env.APPDATA, 'Planwerk', 'data', 'ci-markierung.txt');

  await step('Installer still (ohne Administratorrechte)', async () => {
    const r = spawnSync(SETUP, ['/S'], { timeout: 300000, windowsHide: true });
    assert.strictEqual(r.status, 0, `Installer-Code ${r.status}`);
    assert.ok(fs.existsSync(installedExe), `${installedExe} fehlt`);
    assert.ok(fs.existsSync(path.join(installDir, 'Uninstall Planwerk.exe')), 'Deinstallationsprogramm fehlt');
    const startMenu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Planwerk.lnk');
    assert.ok(fs.existsSync(startMenu), 'Startmenü-Eintrag fehlt');
    const desktop = path.join(os.homedir(), 'Desktop', 'Planwerk.lnk');
    console.log(`Desktop-Verknüpfung: ${fs.existsSync(desktop) ? 'ja' : 'nein'}`);
    const res = await selftest(installedExe, 'installiert');
    assert.strictEqual(res.variant, 'installed');
    fs.mkdirSync(path.dirname(dataMarker), { recursive: true });
    fs.writeFileSync(dataMarker, 'Daten');
  });

  await step('Update installiert: Installer läuft still durch', async () => {
    const source = path.join(WORK, `Planwerk-Setup-${V}.exe`);
    fs.copyFileSync(SETUP, source);
    clearLog();
    appInstall({ variant: 'installed', exePath: installedExe, source, version: V });
    await waitFor(() => /Update installiert|Fehler/.test(readLog()), 300000, 'Update-Skript (installiert)');
    assert.match(readLog(), /Update installiert/, readLog());
    assert.ok(fs.existsSync(installedExe));
    assert.ok(!fs.existsSync(`${installDir}.update-sicherung`), 'Sicherung aufgeräumt');
    assert.ok(!fs.existsSync(source), 'Download aufgeräumt');
  });

  await step('Update installiert: falsche Version → Programmordner zurück', async () => {
    const source = path.join(WORK, `Planwerk-Setup-${V}.exe`);
    fs.copyFileSync(SETUP, source);
    clearLog();
    appInstall({ variant: 'installed', exePath: installedExe, source, version: '9.9.9' });
    await waitFor(() => /wiederhergestellt|Wiederherstellen fehlgeschlagen/.test(readLog()), 300000, 'Rückfall');
    console.log(readLog());
    assert.match(readLog(), /Vorherige Version wiederhergestellt/);
    assert.ok(!fs.existsSync(`${installDir}.update-sicherung`), 'Sicherung zurückverschoben');
    const res = await selftest(installedExe, 'nach-rueckfall');
    assert.strictEqual(res.variant, 'installed');
  });

  await step('Deinstallation still: Programm weg, Daten bleiben', async () => {
    spawnSync(path.join(installDir, 'Uninstall Planwerk.exe'), ['/S'], { timeout: 120000, windowsHide: true });
    await waitFor(() => !fs.existsSync(installedExe), 120000, 'Deinstallation');
    assert.ok(fs.existsSync(dataMarker), 'Daten wurden gelöscht!');
  });

  console.log('\n—— Ergebnis ——');
  for (const [ok, name] of results) console.log(`${ok ? '✔' : '✖'} ${name}`);
  const failed = results.filter(([ok]) => !ok).length;
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
