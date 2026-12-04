'use strict';
/**
 * Windows-Prüfungen im Release-Workflow, nach «npm run dist». Echt statt
 * simuliert – mit den gebauten Dateien und NTFS:
 *
 *  1. Portable .exe mit «aus dem Internet»-Markierung: Selbsttest läuft
 *     (inkl. Update-Kern: eigener Entpack-Ordner pro Start), Markierung ist
 *     danach weg (keine SmartScreen-Warnung mehr).
 *  2. Tausch der portablen .exe durch den Update-Kern (vendor/sphere-core),
 *     während die Datei gesperrt ist (wie durch einen Virenscanner): wartet und
 *     tauscht; bleibt sie zu lange gesperrt, bleibt die alte Version unverändert.
 *  3. Installer still: Installation, Verknüpfungen, Selbsttest «installiert» (Tresor mit Windows-Schutz in beide
 *     Richtungen wie Planwerk 1.2, Verbund) – auch mit geerbtem PORTABLE_EXECUTABLE_FILE (bleibt «installiert»).
 *  4. Verbund der installierten Version: Anmeldedatei, Link-Protokoll planwerk:// («"<exe>" -- "%1"»), ein Link wie
 *     aus dem Browser kommt bei der laufenden App an, andere Apps werden aus einer Sitzung mit Administratorrechten
 *     nicht gestartet, Beenden über das Schliessen des Fensters (kein Planwerk-Prozess bleibt übrig).
 *  5. Deinstallation still: Programm weg, Daten bleiben, planwerk:// ausgetragen.
 *
 * Das Einspielen aus der echten App heraus (installiert und portabel) prüft
 * danach vendor/sphere-core/ci/windows-update-test.ps1 (release.yml).
 * Alle Pfade enthalten Leerzeichen und einen Umlaut, wie bei Patrick
 * («…\Software\Planwerk für mich\Planwerk.exe»).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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
const core = require(path.join(ROOT, 'vendor', 'sphere-core', 'electron', 'update', 'index.cjs'));
// Nur für die Testsperre (wie ein Virenscanner) und den Link «wie aus dem Browser» – Planwerk selbst startet nie PowerShell
const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const PROTOKOLL_KEY = 'HKCU\\Software\\Classes\\planwerk';

/** Standardwert von HKCU\Software\Classes\planwerk\shell\open\command (oder null). */
function protokollBefehl() {
  const r = spawnSync(path.join(SYS32, 'reg.exe'), ['query', `${PROTOKOLL_KEY}\\shell\\open\\command`, '/ve'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return null;
  const line = String(r.stdout).split(/\r?\n/).find((l) => /REG_SZ/.test(l));
  return line ? line.replace(/^.*?REG_SZ\s+/, '').trim() : null;
}

/** Gleicher Windows-Pfad (Gross-/Kleinschreibung egal). */
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
/** Gleicher Protokoll-Befehl (Pfad darin ohne Gross-/Kleinschreibung). */
const sameCmd = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/** Laufende Planwerk.exe (alle Prozesse, auch Hilfsprozesse von Electron). */
function planwerkProzesse() {
  const r = spawnSync(path.join(SYS32, 'tasklist.exe'), ['/FI', 'IMAGENAME eq Planwerk.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  return String(r.stdout || '').split(/\r?\n/).filter((l) => /^"Planwerk\.exe"/i.test(l));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(500);
  }
  throw new Error(`Zeitüberschreitung: ${what}`);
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

/** Versteckt? attrib.exe zeigt die Attribute vor dem Pfad (z. B. «A   H    C:\…»). */
function isHidden(file) {
  const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'attrib.exe'), [file], { encoding: 'utf8', windowsHide: true });
  const line = String(r.stdout || '').split(/\r?\n/)[0] || '';
  const at = line.indexOf(':\\');
  return at > 1 && /H/.test(line.slice(0, at - 1));
}

async function selftest(exe, label, env = {}) {
  const out = path.join(BASE, `selbsttest-${label}.json`);
  fs.rmSync(out, { force: true });
  const r = spawnSync(exe, ['--selftest', out], { timeout: 240000, windowsHide: true, env: { ...process.env, ...env } });
  let res = null;
  const read = () => { try { res = JSON.parse(fs.readFileSync(out, 'utf8')); return true; } catch { return false; } };
  // Der portable Starter entpackt zuerst – Ergebnis notfalls kurz abwarten
  try { await waitFor(read, 60000, 'Ergebnis'); } catch {
    throw new Error(`Selbsttest «${label}»: kein Ergebnis (Code ${r.status}${r.error ? `, ${r.error.message}` : ''})`);
  }
  console.log(JSON.stringify(res, null, 2));
  assert.ok(res.ok, `Selbsttest «${label}» fehlgeschlagen`);
  assert.strictEqual(res.version, V, 'Version');
  // Tresor: Windows-Schutz (DPAPI, synchrone Schnittstelle wie bis 1.2) – key.bin in beide Richtungen lesbar
  assert.ok(res.checks.tresor && res.checks.tresor.ok && res.checks.tresor.device === 'sync' && res.checks.tresor.protected === true, 'Tresor ohne Windows-Schutz');
  assert.ok(res.checks.verbund && res.checks.verbund.ok, 'Verbund im Selbsttest');
  return res;
}

/** Auftrag für den Tausch der portablen .exe – so, wie ihn der Kern in der App schreibt. */
function portableJob(target, newFile) {
  const buf = fs.readFileSync(newFile);
  return {
    v: 1, mode: 'portable', target, newFile,
    backup: path.join(path.dirname(target), `.${path.basename(target, '.exe')}.vorherige-version.exe`),
    sha256: sha256(buf), size: buf.length, waitPids: [exitedPid()], relaunch: false, relaunchArgs: [],
    log: path.join(WORK, 'tausch.log'), marker: path.join(WORK, 'tausch.ok'), status: null, keepBackup: true,
  };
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

  await step('Portable .exe mit Internet-Markierung (Selbsttest inkl. Update-Kern)', async () => {
    const dir = path.join(BASE, 'Portabel');
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, 'Planwerk.exe');
    fs.copyFileSync(PORTABLE, exe);
    fs.writeFileSync(`${exe}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://github.com/\r\n');
    assert.ok(fs.existsSync(`${exe}:Zone.Identifier`), 'Markierung gesetzt');
    const res = await selftest(exe, 'portabel');
    assert.strictEqual(res.variant, 'portable');
    assert.ok(res.checks.update && res.checks.update.ok && res.checks.update.mode === 'portable', 'Update-Kern erkennt die portable Version');
    assert.strictEqual(res.checks.verbund.art, 'portable', 'Verbund: Art');
    assert.ok(samePath(res.checks.verbund.exe, exe), `Verbund: die portable .exe selbst, nicht der Entpack-Ordner (${res.checks.verbund.exe})`);
    assert.ok(!fs.existsSync(`${exe}:Zone.Identifier`), 'Markierung wurde nicht entfernt');
  });

  await step('Update-Kern: gesperrte portable .exe wird abgewartet, dann getauscht', async () => {
    const dir = path.join(BASE, 'Gesperrt');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    fs.writeFileSync(target, 'ALT');
    const newFile = path.join(WORK, 'Planwerk-9.9.9.exe'); // anderer Ordner: wird daneben kopiert und nochmals geprüft
    fs.writeFileSync(newFile, crypto.randomBytes(200000));
    const job = portableJob(target, newFile);
    const expected = fs.readFileSync(newFile);
    const locker = await lockFor(target, 6);
    const t0 = Date.now();
    const r = await core.runPortableSwap(job, { log: (m) => console.log(`  ${m}`) });
    const waited = (Date.now() - t0) / 1000;
    locker.kill();
    assert.deepStrictEqual(r, { ok: true });
    assert.ok(waited >= 4, `hat nicht auf die Sperre gewartet (${waited} s)`);
    assert.ok(fs.readFileSync(target).equals(expected), 'neue .exe am Platz');
    assert.strictEqual(fs.readFileSync(job.backup, 'utf8'), 'ALT', 'alte .exe als Sicherung');
    assert.ok(isHidden(job.backup), 'Sicherung ist versteckt');
    assert.ok(!fs.existsSync(newFile), 'Download aufgeräumt');
    assert.ok(!fs.existsSync(path.join(dir, '.Planwerk.neue-version.exe')), 'Zwischendatei aufgeräumt');
  });

  await step('Update-Kern: bleibt die .exe gesperrt, bleibt die alte Version unverändert', async () => {
    const dir = path.join(BASE, 'Zu lange gesperrt');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Planwerk.exe');
    fs.writeFileSync(target, 'ALT');
    const newFile = path.join(WORK, 'Planwerk-9.9.8.exe');
    fs.writeFileSync(newFile, crypto.randomBytes(50000));
    const job = portableJob(target, newFile);
    const locker = await lockFor(target, 20);
    const r = await core.runPortableSwap(job, { log: (m) => console.log(`  ${m}`), retryDelayMs: 100 });
    locker.kill();
    await sleep(500);
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /gesperrt/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'ALT', 'alte .exe unverändert');
    assert.ok(!fs.existsSync(job.backup), 'keine halbe Sicherung');
    assert.ok(!fs.existsSync(path.join(dir, '.Planwerk.neue-version.exe')), 'Zwischendatei aufgeräumt');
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
    assert.ok(res.checks.update && res.checks.update.ok && res.checks.update.mode === 'installer', 'Update-Kern erkennt die installierte Version');
    assert.strictEqual(res.checks.verbund.art, 'installer', 'Verbund: Art');
    assert.ok(sameCmd(res.checks.verbund.befehl, `"${installedExe}" -- "%1"`), `Verbund: Befehl für planwerk:// (${res.checks.verbund.befehl})`);
    // Von einer portablen App gestartet (geerbtes PORTABLE_EXECUTABLE_FILE): Planwerk bleibt «installiert»
    const other = path.join(BASE, 'Andere App', 'Zenit.exe');
    const inh = await selftest(installedExe, 'geerbt', { PORTABLE_EXECUTABLE_FILE: other, PORTABLE_EXECUTABLE_DIR: path.dirname(other) });
    assert.strictEqual(inh.variant, 'installed', 'mit geerbter PORTABLE_EXECUTABLE_FILE nicht mehr «installiert»');
    assert.strictEqual(inh.inherited, true, 'geerbte Variable nicht erkannt');
    assert.strictEqual(inh.checks.verbund.art, 'installer', 'Verbund mit geerbter Variable');
    fs.mkdirSync(path.dirname(dataMarker), { recursive: true });
    fs.writeFileSync(dataMarker, 'Daten');
  });

  await step('Verbund (installiert): Anmeldedatei, planwerk://, Link wie aus dem Browser, Beenden', async () => {
    const dir = path.join(BASE, 'Verbund Test');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, 'ergebnis.json');
    const env = { ...process.env, PLANWERK_VERBUND_TEST_OUT: out };
    const read = () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } };
    // Sicherheitshalber: keine Planwerk von früheren Schritten mehr offen (sonst zählt sie unten als «übrig»)
    spawnSync(path.join(SYS32, 'taskkill.exe'), ['/F', '/IM', 'Planwerk.exe', '/T'], { windowsHide: true });
    await sleep(2000);
    assert.deepStrictEqual(planwerkProzesse(), [], 'Planwerk lief schon vor dem Test');
    const p = spawn(installedExe, [], { env: { ...env, PLANWERK_VERBUND_TEST_STARTEN: 'zenit' }, stdio: 'ignore', windowsHide: true });
    let exited = null;
    p.once('exit', (code) => { exited = code; });
    try {
      await waitFor(() => { const r = read(); return !!(r && r.bereit); }, 90000, 'Verbund-Test bereit');
      const r = read();
      console.log(JSON.stringify(r, null, 2));
      assert.strictEqual(r.version, V);
      assert.strictEqual(r.variant, 'installed');
      assert.strictEqual(r.art, 'installer');
      assert.ok(samePath(r.verbundExe, installedExe), `Verbund: ${r.verbundExe}`);
      assert.ok(r.anmeldung && (r.anmeldung.geschrieben || r.anmeldung.grund === 'unverändert'), `Anmeldedatei: ${JSON.stringify(r.anmeldung)}`);
      assert.ok(r.protokoll && r.protokoll.registriert, `planwerk:// nicht eingetragen (${r.protokoll && r.protokoll.grund})`);
      // Aus einer Sitzung mit Administratorrechten (GitHub-Runner) startet der Verbund keine andere App
      assert.ok(r.starten && r.starten.ok === false && ['erhoeht', 'nicht-installiert', 'rechte-unbekannt'].includes(r.starten.grund), `Zenit-Start: ${JSON.stringify(r.starten)}`);
      const liste = Array.isArray(r.liste) ? r.liste : [];
      assert.ok(liste.some((e) => e.id === 'planwerk' && e.zustand === 'aktuell' && e.taste === 3), 'App-Leiste: Planwerk «aktuell» auf Alt+3');
      assert.ok(liste.some((e) => e.id === 'zenit' && e.zustand === 'fehlt' && e.installierbar), 'App-Leiste: Zenit «Installieren»');
      const regFile = path.join(process.env.LOCALAPPDATA, 'Sphere Interactive', 'Apps', 'planwerk.json');
      const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
      console.log(JSON.stringify(reg));
      assert.ok(samePath(reg.exe, installedExe), `Anmeldedatei: exe ${reg.exe}`);
      assert.strictEqual(reg.art, 'installer', 'Anmeldedatei: art');
      assert.strictEqual(reg.version, V, 'Anmeldedatei: version');
      assert.deepStrictEqual(reg.aktionen, ['aufgabe', 'oeffnen'], 'Anmeldedatei: aktionen');
      const befehl = protokollBefehl();
      assert.ok(sameCmd(befehl, `"${installedExe}" -- "%1"`), `planwerk:// falsch eingetragen: ${befehl}`);
      // Link wie aus dem Browser: Windows startet Planwerk über das Protokoll, die laufende App übernimmt ihn
      const link = 'planwerk://aufgabe?v=2&titel=Aus%20dem%20Browser&faellig=2026-12-24&quelle=mail';
      const sh = spawnSync(PS, ['-NoProfile', '-NonInteractive', '-Command', `Start-Process '${link}'`], { env, windowsHide: true, timeout: 60000 });
      assert.strictEqual(sh.status, 0, 'Link liess sich nicht öffnen');
      await waitFor(() => { const x = read(); return !!(x && Array.isArray(x.absichten) && x.absichten.length); }, 60000, 'Link bei der laufenden App');
      const a = read().absichten;
      console.log(JSON.stringify(a));
      assert.deepStrictEqual(a.map((x) => [x.type, x.title, x.source, x.due]), [['task', 'Aus dem Browser', 'mail', '2026-12-24']], 'Link nicht richtig übernommen');
      assert.strictEqual(exited, null, 'die erste Planwerk hat sich beendet');
      // «Beenden» wie im Infobereich (Fenster verborgen, Symbol im Infobereich): derselbe Weg wie das Menü dort.
      // Danach darf kein Planwerk-Prozess übrig bleiben (Lehre aus Mail 1.1.0: ein zweites app.quit() im falschen
      // Moment liess den Prozess ohne Fenster weiterlaufen).
      const t0 = Date.now();
      fs.writeFileSync(path.join(dir, 'beenden'), '');
      try { await waitFor(() => exited !== null, 30000, 'Beenden'); } catch { /* unten gemeldet */ }
      console.log(`Beenden: ${exited !== null ? `Code ${exited} nach ${Date.now() - t0} ms` : 'nicht beendet'} ${JSON.stringify((read() || {}).beenden || null)}`);
      // Hilfsprozesse von Electron dürfen sich noch kurz beenden – danach muss alles weg sein
      try { await waitFor(() => planwerkProzesse().length === 0, 15000, 'Hilfsprozesse'); } catch { /* unten gemeldet */ }
      const rest = planwerkProzesse();
      const b = (read() || {}).beenden;
      assert.ok(b && b.infobereich === true && Array.isArray(b.fenster) && b.fenster.every((v) => v === false), `Planwerk lief nicht verborgen im Infobereich: ${JSON.stringify(b)}`);
      assert.strictEqual(exited, 0, `Planwerk hat sich nicht sauber beendet (Code ${exited})`);
      assert.deepStrictEqual(rest, [], `Planwerk-Prozesse übrig: ${rest.join(' | ')}`);
    } finally {
      if (exited === null) try { p.kill(); } catch { /* egal */ }
      spawnSync(path.join(SYS32, 'taskkill.exe'), ['/F', '/IM', 'Planwerk.exe', '/T'], { windowsHide: true });
    }
  });

  await step('Deinstallation still: Programm weg, Daten bleiben, planwerk:// ausgetragen', async () => {
    assert.ok(protokollBefehl(), 'planwerk:// war vor dem Deinstallieren nicht eingetragen');
    spawnSync(path.join(installDir, 'Uninstall Planwerk.exe'), ['/S'], { timeout: 120000, windowsHide: true });
    await waitFor(() => !fs.existsSync(installedExe), 120000, 'Deinstallation');
    assert.ok(fs.existsSync(dataMarker), 'Daten wurden gelöscht!');
    await waitFor(() => protokollBefehl() === null, 20000, 'planwerk:// beim Deinstallieren entfernt');
  });

  console.log('\n—— Ergebnis ——');
  for (const [ok, name] of results) console.log(`${ok ? '✔' : '✖'} ${name}`);
  const failed = results.filter(([ok]) => !ok).length;
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
