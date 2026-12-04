'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { signManifest, verifyManifest, compareVersions } = require('../electron/update-manifest');
const { Updater, cleanupRules } = require('../electron/updater');
const upd = require('../vendor/sphere-core/electron/update/index.cjs');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' });
const REPO = '2014patrick/planwerk-releases';

const sha = (b) => crypto.createHash('sha512').update(b).digest('base64');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function release(version, exe, { tamper = false, key = PRIV, setup = null, counter = null } = {}) {
  const manifest = signManifest({
    app: 'planwerk', version, file: `Planwerk-${version}-portable.exe`, size: exe.length,
    sha512: sha(exe), releasedAt: '2026-11-28T12:00:00Z', notes: 'Neu',
    ...(setup ? { setupFile: `Planwerk-Setup-${version}.exe`, setupSize: setup.length, setupSha512: sha(setup) } : {}),
  }, key);
  const served = tamper ? Buffer.concat([exe.subarray(0, -1), Buffer.from([exe[exe.length - 1] ^ 1])]) : exe;
  const base = `https://github.com/${REPO}/releases/download/v${version}`;
  return async (url) => {
    if (counter) counter.push(url);
    if (url.startsWith('https://api.github.com/')) {
      assert.strictEqual(url, `https://api.github.com/repos/${REPO}/releases/latest`);
      return new Response(JSON.stringify({ tag_name: 'v' + version, assets: [
        { name: 'latest.json', browser_download_url: `${base}/latest.json` },
        { name: manifest.file, browser_download_url: `${base}/${manifest.file}` },
        ...(setup ? [{ name: manifest.setupFile, browser_download_url: `${base}/${manifest.setupFile}` }] : []),
      ] }), { status: 200 });
    }
    if (url.endsWith('latest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
    if (setup && url.endsWith(manifest.setupFile)) return new Response(setup, { status: 200 });
    if (url.endsWith('.exe')) return new Response(served, { status: 200 });
    return new Response('nope', { status: 404 });
  };
}

const noFetch = async () => { throw new Error('kein Netz erwartet'); };

/**
 * Wie auf dem PC: Programm in einem Ordner mit Leerzeichen und Umlaut, Temp-Ordner, Datenordner.
 * Der Kern läuft wie unter Windows (platform: 'win32'); nur das Starten von Programmen ist ersetzt.
 */
function machine(dir = tmp()) {
  const m = {
    dir,
    temp: path.join(dir, 'Temp'),
    userData: path.join(dir, 'AppData', 'Planwerk'),
    workDir: path.join(dir, 'Temp', 'planwerk-update'),
    portable: path.join(dir, 'Planwerk für mich', 'Planwerk.exe'),
    installed: path.join(dir, 'Programs', 'planwerk', 'Planwerk.exe'),
    launches: [],
    relaunches: [],
    helpers: [],
  };
  for (const d of [m.temp, m.userData, path.dirname(m.portable), path.dirname(m.installed)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(m.portable, 'ALT');
  fs.writeFileSync(m.installed, 'ALT');
  return m;
}

/** Start eines Programms: der Update-Helfer läuft echt (im selben Prozess), alles andere wird notiert. */
function launcher(m, { fail = null, helper = true } = {}) {
  return async (file, args) => {
    m.launches.push({ file, args });
    if (fail) throw Object.assign(new Error(fail), { code: fail });
    const flag = args.find((a) => a.startsWith('--planwerk-update-helfer='));
    if (flag && helper) {
      const jobFile = flag.slice('--planwerk-update-helfer='.length);
      m.helpers.push(upd.runUpdateHelperProcess(jobFile, {
        launch: async (f, a) => { m.relaunches.push({ file: f, args: a }); },
        swapOptions: { isAlive: () => false, settleMs: 0, retryDelayMs: 5 },
      }));
    }
    return 4242;
  };
}

function core(m, variant, version, launch) {
  return upd.createUpdateCore({
    appId: 'planwerk',
    currentVersion: version,
    mode: variant === 'dev' ? null : variant,
    target: variant === 'installed' ? m.installed : variant === 'portable' ? m.portable : null,
    execPath: path.join(m.temp, 'nsA1B2.tmp', 'app', 'Planwerk.exe'), // Entpack-Ordner der portablen .exe
    platform: 'win32',
    tempDir: m.temp,
    statusFile: path.join(m.userData, upd.STATUS_FILE),
    pid: 999991,
    ppid: 999992,
    launch: launch || (async () => { throw new Error('darf nicht starten'); }),
    log: { warn() {} },
  });
}

function updater(m, { variant = 'portable', version = '1.0.0', fetchImpl = noFetch, launch = null, c = null } = {}) {
  return new Updater({
    repo: REPO, currentVersion: version, publicKeyPem: PUB, workDir: m.workDir, fetchImpl, variant,
    stateFile: path.join(m.userData, 'update-state.json'), core: c || core(m, variant, version, launch),
  });
}

/** Neustart der App: neuer Kern + Updater, Ergebnis des letzten Updates auswerten, Download wieder bereitlegen. */
async function restart(m, opts) {
  const u = updater(m, opts);
  u.restore(u.core.evaluateLastUpdate());
  await u.prepare();
  return u;
}

// ------------------------------------------------------------------ Manifest --
test('Signatur: gültig, manipuliert, falscher Schlüssel', () => {
  const m = signManifest({ app: 'planwerk', version: '1.2.3', file: 'Planwerk-1.2.3-portable.exe', size: 10, sha512: crypto.createHash('sha512').update('x').digest('base64'), releasedAt: 'x', notes: '' }, PRIV);
  assert.ok(verifyManifest(m, PUB));
  assert.ok(!verifyManifest({ ...m, version: '9.9.9' }, PUB), 'Version verändert');
  assert.ok(!verifyManifest({ ...m, sha512: crypto.createHash('sha512').update('y').digest('base64') }, PUB), 'Hash verändert');
  const other = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.ok(!verifyManifest(signManifest({ ...m, signature: undefined }, other), PUB), 'fremder Schlüssel');
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

test('Manifest v2: Installer mitsigniert, keine Abschwächung möglich', () => {
  const exe = crypto.randomBytes(100);
  const setup = crypto.randomBytes(200);
  const m = signManifest({ app: 'planwerk', version: '1.1.0', file: 'Planwerk-1.1.0-portable.exe', size: 100, sha512: sha(exe), setupFile: 'Planwerk-Setup-1.1.0.exe', setupSize: 200, setupSha512: sha(setup), releasedAt: 'x', notes: '' }, PRIV);
  assert.strictEqual(verifyManifest(m, PUB), 2);
  assert.strictEqual(verifyManifest(m, PUB, { requireSetup: true }), 2);
  assert.strictEqual(verifyManifest({ ...m, setupSha512: sha(exe) }, PUB), false, 'Installer-Hash verändert – v1 allein reicht nicht');
  const { signature2, setupFile, setupSize, setupSha512, ...v1only } = m;
  assert.strictEqual(verifyManifest(v1only, PUB), 1, 'Planwerk 1.0.x prüft weiterhin v1');
  assert.strictEqual(verifyManifest(v1only, PUB, { requireSetup: true }), false, 'installierte Version verlangt v2');
});

test('Alle bisherigen Versionen nehmen das neue Manifest an (Prüfcode aus 1.0.1 und 1.1.0)', () => {
  const v101 = require('./fixtures/update-manifest-1.0.1');
  const v110 = require('./fixtures/update-manifest-1.1.0');
  const exe = crypto.randomBytes(100);
  const m = signManifest({ app: 'planwerk', version: '1.2.0', file: 'Planwerk-1.2.0-portable.exe', size: 100, sha512: sha(exe), setupFile: 'Planwerk-Setup-1.2.0.exe', setupSize: 50, setupSha512: sha(exe.subarray(0, 50)), releasedAt: '2026-12-04T12:00:00Z', notes: 'WICHTIG für alle mit Version 1.0.x: …\nNeu: Updates ohne PowerShell' }, PRIV);
  assert.strictEqual(v101.verifyManifest(m, PUB), true);
  assert.strictEqual(v110.verifyManifest(m, PUB), 2);
  assert.strictEqual(v110.verifyManifest(m, PUB, { requireSetup: true }), 2);
  for (const bad of [{ ...m, sha512: sha(Buffer.from('x')) }, { ...m, version: '9.9.9' }, { ...m, notes: 'anders' }]) {
    assert.strictEqual(v101.verifyManifest(bad, PUB), false);
    assert.strictEqual(v110.verifyManifest(bad, PUB, { requireSetup: true }), false);
  }
  assert.strictEqual(v110.verifyManifest({ ...m, setupSha512: sha(Buffer.from('y')) }, PUB, { requireSetup: true }), false);
});

// ---------------------------------------------------------------- Download --
test('Gültiges Update wird aus planwerk-releases geladen, geprüft und dem Kern übergeben', async () => {
  const m = machine();
  const exe = crypto.randomBytes(300000);
  const u = updater(m, { fetchImpl: release('1.0.1', exe) });
  const s = await u.check();
  assert.equal(s.status, 'ready', s.error);
  assert.ok(fs.readFileSync(u.readyFile).equals(exe));
  assert.ok(u.core.hasPending());
  assert.strictEqual(u.core.pending().version, '1.0.1');
  assert.strictEqual(s.releaseUrl, `https://github.com/${REPO}/releases/latest`);
});

test('Manipulierte .exe wird verworfen', async () => {
  const m = machine();
  const u = updater(m, { fetchImpl: release('1.0.1', crypto.randomBytes(5000), { tamper: true }) });
  const s = await u.check();
  assert.equal(s.status, 'error');
  assert.match(s.error, /Prüfsumme/);
  assert.equal(u.readyFile, null);
  assert.ok(!u.core.hasPending());
});

test('Fremd signiertes Update wird verworfen', async () => {
  const evil = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const u = updater(machine(), { fetchImpl: release('1.0.1', crypto.randomBytes(5000), { key: evil }) });
  const s = await u.check();
  assert.equal(s.status, 'error');
  assert.match(s.error, /Signatur/);
});

test('Ältere oder gleiche Version wird nicht installiert (kein Downgrade)', async () => {
  const u = updater(machine(), { fetchImpl: release('1.0.0', crypto.randomBytes(5000)) });
  assert.equal((await u.check()).status, 'uptodate');
  const v = updater(machine(), { fetchImpl: release('0.9.0', crypto.randomBytes(5000)) });
  assert.equal((await v.check()).status, 'uptodate');
});

test('Installierte Version lädt den Installer', async () => {
  const exe = crypto.randomBytes(3000);
  const setup = crypto.randomBytes(7000);
  const u = updater(machine(), { variant: 'installed', version: '1.0.1', fetchImpl: release('1.1.0', exe, { setup }) });
  const s = await u.check();
  assert.equal(s.status, 'ready', s.error);
  assert.ok(fs.readFileSync(u.readyFile).equals(setup));
  assert.match(path.basename(u.readyFile), /^Planwerk-Setup-1\.1\.0\.exe$/);
});

test('Ohne einspielbare Variante (Entwicklung, kein Windows): nur Hinweis, kein Download', async () => {
  const m = machine();
  const calls = [];
  const u = updater(m, { variant: 'dev', fetchImpl: release('1.1.0', crypto.randomBytes(3000), { counter: calls }) });
  assert.strictEqual(u.state.canInstall, false);
  assert.equal((await u.check()).status, 'manual');
  assert.ok(!calls.some((c) => c.endsWith('.exe')), 'nichts heruntergeladen');
  const linux = new Updater({ repo: REPO, currentVersion: '1.0.0', publicKeyPem: PUB, workDir: m.workDir, fetchImpl: noFetch, variant: 'portable',
    core: upd.createUpdateCore({ appId: 'planwerk', currentVersion: '1.0.0', mode: 'portable', target: m.portable, platform: 'linux', tempDir: m.temp }) });
  assert.strictEqual(linux.state.canInstall, false);
  assert.deepStrictEqual(await linux.install(), { started: false, error: 'Kein Update bereit' });
});

test('Nach Neustart: fertiger Download wird wiederverwendet (kein neuer Download), manipulierter nicht', async () => {
  const m = machine();
  const exe = crypto.randomBytes(4000);
  const first = updater(m, { version: '1.0.1', fetchImpl: release('1.1.0', exe) });
  assert.equal((await first.check()).status, 'ready');
  const calls = [];
  const second = await restart(m, { version: '1.0.1', fetchImpl: release('1.1.0', exe, { counter: calls }) });
  assert.equal(second.state.status, 'ready');
  assert.ok(second.core.hasPending(), 'wieder im Kern bereitgelegt');
  assert.equal((await second.check()).status, 'ready');
  assert.equal(calls.length, 0, 'keine Anfrage an GitHub');
  fs.appendFileSync(second.readyFile, 'x');
  const third = await restart(m, { version: '1.0.1', fetchImpl: release('1.1.0', exe) });
  assert.notEqual(third.state.status, 'ready');
  assert.ok(!third.core.hasPending());
  // Inzwischen von Hand auf die neue Version gewechselt: alter Download zählt nicht mehr
  const fourth = await restart(m, { version: '1.1.0' });
  assert.notEqual(fourth.state.status, 'ready');
});

// --------------------------------------------------------------- Einspielen --
test('Portabel: Einspielen über den Kern – Helfer tauscht die .exe, Neustart, Meldung beim nächsten Start', async () => {
  const m = machine();
  const exe = crypto.randomBytes(20000);
  const u = updater(m, { version: '1.1.0', fetchImpl: release('1.2.0', exe), launch: launcher(m) });
  assert.equal((await u.check()).status, 'ready');
  const r = await u.install({ relaunch: true, relaunchArgs: ['--autostart'] });
  assert.deepStrictEqual(r, { started: true, mode: 'portable' });
  assert.strictEqual(u.state.status, 'installing');
  assert.strictEqual(m.launches.length, 1);
  assert.strictEqual(m.launches[0].file, path.join(m.temp, 'nsA1B2.tmp', 'app', 'Planwerk.exe'), 'Planwerk selbst als Helfer');
  assert.match(m.launches[0].args[0], /^--planwerk-update-helfer=.+\.json$/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(m.userData, 'update-state.json'), 'utf8')).pending, 'Versuch vermerkt');
  const [res] = await Promise.all(m.helpers);
  assert.deepStrictEqual(res, { ok: true });
  assert.ok(fs.readFileSync(m.portable).equals(exe), 'neue .exe am Platz');
  assert.strictEqual(fs.readFileSync(path.join(path.dirname(m.portable), '.Planwerk.vorherige-version.exe'), 'utf8'), 'ALT', 'alte als Sicherung');
  assert.deepStrictEqual(m.relaunches, [{ file: m.portable, args: ['--updated', '--autostart'] }]);
  assert.match(fs.readFileSync(path.join(m.temp, 'planwerk-update.log'), 'utf8'), /Update eingespielt/);

  // Nächster Start mit der neuen Version: einmal melden
  const next = await restart(m, { version: '1.2.0' });
  assert.deepStrictEqual(next.state.lastResult, { ok: true, version: '1.2.0', from: '1.1.0' });
  assert.strictEqual(next.state.installed.version, '1.2.0');
  assert.strictEqual(next.state.failed, null);
  assert.ok(!fs.existsSync(path.join(m.userData, upd.STATUS_FILE)), 'Status nur einmal');
  const st = JSON.parse(fs.readFileSync(path.join(m.userData, 'update-state.json'), 'utf8'));
  assert.ok(!st.pending && !st.ready && !st.failed);
  next.dismissResult();
  assert.strictEqual(next.state.lastResult, null);
  const again = await restart(m, { version: '1.2.0' });
  assert.strictEqual(again.state.lastResult, null, 'kein zweites Mal');
});

test('Installiert: das geprüfte Setup startet direkt (--updated /S), ohne PowerShell', async () => {
  const m = machine();
  const setup = crypto.randomBytes(9000);
  const u = updater(m, { variant: 'installed', version: '1.1.0', fetchImpl: release('1.2.0', crypto.randomBytes(3000), { setup }), launch: launcher(m) });
  assert.equal((await u.check()).status, 'ready');
  assert.deepStrictEqual(await u.install({ relaunch: false }), { started: true, mode: 'installer' });
  assert.deepStrictEqual(m.launches, [{ file: u.readyFile, args: ['--updated', '/S'] }]);
  const status = upd.readStatus(path.join(m.userData, upd.STATUS_FILE));
  assert.strictEqual(status.state, 'started');
  assert.strictEqual(status.mode, 'installed');
  assert.strictEqual(status.to, '1.2.0');

  // «Jetzt neu starten»: Setup startet Planwerk danach wieder (--force-run), versteckter Start bleibt versteckt
  const m2 = machine();
  const v = updater(m2, { variant: 'installed', version: '1.1.0', fetchImpl: release('1.2.0', crypto.randomBytes(3000), { setup }), launch: launcher(m2) });
  await v.check();
  await v.install({ relaunch: true, relaunchArgs: ['--autostart'] });
  assert.deepStrictEqual(m2.launches[0].args, ['--updated', '/S', '--force-run']);
  const next = updater(m2, { variant: 'installed', version: '1.2.0' });
  const last = next.core.evaluateLastUpdate();
  assert.deepStrictEqual(last.relaunchArgs, ['--autostart'], 'Schalter für den Neustart bleiben erhalten');
  next.restore(last);
  assert.deepStrictEqual(next.state.lastResult, { ok: true, version: '1.2.0', from: '1.1.0' });
});

test('Start des Einspielens scheitert: zählt als Versuch, alte Version bleibt, Meldung beim nächsten Start', async () => {
  const m = machine();
  const setup = crypto.randomBytes(9000);
  const u = updater(m, { variant: 'installed', version: '1.1.0', fetchImpl: release('1.2.0', crypto.randomBytes(3000), { setup }), launch: launcher(m, { fail: 'EACCES' }) });
  await u.check();
  const r = await u.install({ relaunch: true });
  assert.strictEqual(r.started, false);
  assert.match(r.error, /EACCES/);
  assert.strictEqual(u.state.status, 'ready', 'Update bleibt bereit');
  assert.match(u.state.error, /konnte nicht gestartet werden/);
  assert.deepStrictEqual({ v: u.state.failed.version, n: u.state.failed.attempts, b: u.state.failed.blocked }, { v: '1.2.0', n: 1, b: false });
  const st = JSON.parse(fs.readFileSync(path.join(m.userData, 'update-state.json'), 'utf8'));
  assert.ok(!st.pending, 'kein offener Versuch');
  assert.strictEqual(st.failed.attempts, 1);

  const calls = [];
  const next = await restart(m, { variant: 'installed', version: '1.1.0', fetchImpl: release('1.2.0', crypto.randomBytes(3000), { setup, counter: calls }) });
  assert.strictEqual(next.state.lastResult.ok, false);
  assert.strictEqual(next.state.lastResult.version, '1.2.0');
  assert.match(next.state.lastResult.error, /Installer liess sich nicht starten \(EACCES\)/);
  assert.strictEqual(next.state.lastResult.attempts, 1, 'nicht doppelt gezählt');
  assert.strictEqual(next.state.status, 'ready', 'wieder bereit – ohne neuen Download');
  assert.strictEqual(calls.length, 0);
  assert.ok(next.autoInstallAllowed());
});

test('Helfer meldet einen Fehler: bisherige Version bleibt, Versuch gezählt, höchstens drei Versuche', async () => {
  const m = machine();
  const exe = crypto.randomBytes(20000);
  for (let i = 1; i <= 3; i++) {
    const u = await restart(m, { version: '1.1.0', fetchImpl: release('1.2.0', exe), launch: launcher(m) });
    if (u.state.status !== 'ready') assert.equal((await u.check()).status, 'ready');
    if (i > 1) {
      assert.strictEqual(u.state.failed.attempts, i - 1);
      assert.strictEqual(u.autoInstallAllowed(), true, `Versuch ${i} erlaubt`);
    }
    // Die geladene Datei wird nach dem Bereitlegen beschädigt → der Helfer prüft nochmals und lehnt ab
    fs.appendFileSync(u.readyFile, 'kaputt');
    m.helpers.length = 0;
    m.relaunches.length = 0;
    assert.strictEqual((await u.install({ relaunch: true })).started, true);
    const [res] = await Promise.all(m.helpers);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(fs.readFileSync(m.portable, 'utf8'), 'ALT', 'alte .exe unverändert');
    assert.deepStrictEqual(m.relaunches, [{ file: m.portable, args: [] }], 'bisherige Version wieder gestartet (ohne --updated)');
    fs.writeFileSync(u.readyFile, exe); // für den nächsten Versuch wieder heil
  }
  const last = await restart(m, { version: '1.1.0', fetchImpl: release('1.2.0', exe) });
  assert.strictEqual(last.state.lastResult.ok, false);
  assert.match(last.state.lastResult.error, /Grösse|Prüfsumme/);
  assert.strictEqual(last.state.lastResult.attempts, 3);
  assert.strictEqual(last.state.lastResult.blocked, true);
  assert.strictEqual(last.state.failed.blocked, true);
  assert.strictEqual(last.state.status, 'ready', 'bleibt geladen (für «Jetzt neu starten»)');
  assert.strictEqual(last.autoInstallAllowed(), false, 'nach drei Fehlschlägen nicht mehr automatisch');
  assert.match(last.state.failed.log, /Update nicht eingespielt/);
});

test('Update von Planwerk 1.1.0 (PowerShell-Updater) auf diese Version wird erkannt', async () => {
  const m = machine();
  // So hinterlässt 1.1.0 den Zustand vor dem Einspielen (ohne Status-Datei des Kerns)
  fs.writeFileSync(path.join(m.userData, 'update-state.json'), JSON.stringify({
    pending: { version: '1.2.0', from: '1.1.0', at: Date.now(), variant: 'portable' },
    ready: { version: '1.2.0', file: path.join(m.workDir, 'Planwerk-1.2.0.exe'), size: 10, sha512: sha(Buffer.from('x')), variant: 'portable' },
  }));
  const u = await restart(m, { version: '1.2.0' });
  assert.deepStrictEqual(u.state.lastResult, { ok: true, version: '1.2.0', from: '1.1.0' });
  assert.notEqual(u.state.status, 'ready');
});

test('Aufräumen beim Start: nur alte/halbe Downloads und Reste des alten Updaters', async () => {
  const m = machine();
  fs.mkdirSync(m.workDir, { recursive: true });
  const old = Date.now() - 2 * 3600 * 1000;
  const put = (file, content = 'x', mtime = null) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    if (mtime) fs.utimesSync(file, new Date(mtime), new Date(mtime));
    return file;
  };
  const gone = [
    put(path.join(m.workDir, 'Planwerk-1.1.0.exe')),
    put(path.join(m.workDir, 'Planwerk-Setup-1.0.1.exe')),
    put(path.join(m.workDir, 'Planwerk-1.3.0.exe.part')),
    put(path.join(m.workDir, 'apply-update.ps1'), 'x', old),
    put(path.join(m.workDir, 'start-update.ps1'), 'x', old),
    put(path.join(m.workDir, 'apply-update.json'), 'x', old),
    put(`${m.portable}.old`, 'x', old),
  ];
  const kept = [
    put(path.join(m.workDir, 'Planwerk-1.3.0.exe')), // neuer als die laufende Version
    put(path.join(m.workDir, 'apply-update.ps1.bak'), 'x', old),
    put(path.join(m.workDir, 'notizen.txt'), 'x', old),
    put(path.join(path.dirname(m.portable), 'Planwerk-Daten', 'PC-1', 'core.sbx'), 'daten', old),
    put(path.join(path.dirname(m.portable), 'Planwerk.exe.old.txt'), 'x', old),
  ];
  const fresh = put(path.join(m.workDir, 'start-update.json')); // gerade erst vom alten Updater geschrieben
  const c = upd.createUpdateCore({ appId: 'planwerk', currentVersion: '1.2.0', mode: 'portable', target: m.portable, platform: 'win32', tempDir: m.temp,
    cleanupRules: cleanupRules({ workDir: m.workDir, variant: 'portable', exePath: m.portable }) });
  await c.cleanupDownloads();
  for (const f of gone) assert.ok(!fs.existsSync(f), `${path.basename(f)} weg`);
  for (const f of [...kept, fresh, m.portable]) assert.ok(fs.existsSync(f), `${path.basename(f)} bleibt`);

  // Installiert: Sicherungsordner des alten Updaters neben dem Programmordner
  const sicherung = path.join(path.dirname(path.dirname(m.installed)), 'planwerk.update-sicherung');
  put(path.join(sicherung, 'Planwerk.exe'), 'ALT', old);
  fs.utimesSync(sicherung, new Date(old), new Date(old));
  const anderes = put(path.join(path.dirname(path.dirname(m.installed)), 'zenit', 'Zenit.exe'), 'x', old);
  const ci = upd.createUpdateCore({ appId: 'planwerk', currentVersion: '1.2.0', mode: 'installed', target: m.installed, platform: 'win32', tempDir: m.temp,
    cleanupRules: cleanupRules({ workDir: m.workDir, variant: 'installed', exePath: m.installed }) });
  await ci.cleanupDownloads();
  assert.ok(!fs.existsSync(sicherung), 'Sicherung des alten Updaters weg');
  assert.ok(fs.existsSync(m.installed) && fs.existsSync(anderes), 'Programm und andere Apps bleiben');
});

test('Kein PowerShell und kein Skript mehr im Update-Weg', () => {
  const root = path.join(__dirname, '..');
  const updater = fs.readFileSync(path.join(root, 'electron', 'updater.js'), 'utf8');
  assert.doesNotMatch(updater, /powershell\.exe|ExecutionPolicy|child_process|\bspawn|\.ps1['"`]|Start-Process/i);
  const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  assert.doesNotMatch(main, /powershell\.exe|ExecutionPolicy|\.ps1['"`]/i);
  assert.match(main, /runHelperModeIfRequested\(app, \{ appId: config\.UPDATE_APP_ID \}\)/);
  // Der Helfer-Modus muss vor allem anderen kommen (vor Einzelinstanz-Sperre, Datenordner, Fenstern)
  const helperAt = main.indexOf('runHelperModeIfRequested(');
  for (const later of ['requestSingleInstanceLock(', "app.setPath('userData'", 'setAppUserModelId(', 'new BrowserWindow(']) {
    assert.ok(main.indexOf(later) > helperAt, `${later} erst nach dem Helfer-Modus`);
  }
  // Der Kern startet Konsolenprogramme nie losgelöst
  return assert.rejects(upd.launchDetached(path.resolve('/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'), ['-File', 'x.ps1']), /darf nicht losgelöst/);
});

test('Beenden: erst speichern, dann einspielen – nie app.quit() mitten im «before-quit»', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const body = main.slice(main.indexOf('async function doQuit()'), main.indexOf('function relaunchSelf()'));
  const code = body.replace(/\/\/.*$/gm, ''); // ohne Kommentare
  const at = (s) => { const i = code.indexOf(s); assert.ok(i >= 0, `${s} fehlt in doQuit`); return i; };
  assert.ok(at('saveAndStop()') < at('setImmediate') && at('setImmediate') < at('updater.install(') && at('updater.install(') < at('app.quit()'),
    'Reihenfolge: speichern → nächste Runde → einspielen → beenden');
  assert.match(body, /!sessionEnding/, 'nie beim Herunterfahren von Windows');
  assert.match(main, /app\.on\('before-quit', \(e\) => \{\s*if \(quitReady\) return;\s*e\.preventDefault\(\);\s*quitApp\(\);/);
});

test('Build: Kern im Paket, portable .exe mit eigenem Entpack-Ordner pro Start', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  assert.match(yml, /^\s+- vendor\/sphere-core\/electron\/update\/\*\*\s*$/m);
  assert.match(yml, /^\s+unpackDirName: true\s*$/m);
  assert.doesNotMatch(yml, /^\s+- .*(vendor\/sphere-core\/\*\*|SPHERE-CORE\.json|sphere-core\/ci|sphere-core\/scripts)/m, 'keine Prüfskripte ins Paket');
});
