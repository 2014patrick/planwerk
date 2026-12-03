'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { signManifest, verifyManifest, compareVersions } = require('../electron/update-manifest');
const { Updater, PORTABLE_SCRIPT, INSTALLED_SCRIPT } = require('../electron/updater');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' });

const sha = (b) => crypto.createHash('sha512').update(b).digest('base64');

function release(version, exe, { tamper = false, key = PRIV, setup = null, counter = null } = {}) {
  const manifest = signManifest({
    app: 'planwerk', version, file: `Planwerk-${version}-portable.exe`, size: exe.length,
    sha512: sha(exe), releasedAt: '2026-11-28T12:00:00Z', notes: 'Neu',
    ...(setup ? { setupFile: `Planwerk-Setup-${version}.exe`, setupSize: setup.length, setupSha512: sha(setup) } : {}),
  }, key);
  const served = tamper ? Buffer.concat([exe.subarray(0, -1), Buffer.from([exe[exe.length - 1] ^ 1])]) : exe;
  const base = 'https://github.com/2014patrick/planwerk/releases/download/v' + version;
  return async (url) => {
    if (counter) counter.push(url);
    if (url.startsWith('https://api.github.com/')) {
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

function updater(fetchImpl, current = '1.0.0', o = {}) {
  return new Updater({
    repo: '2014patrick/planwerk', currentVersion: current, publicKeyPem: PUB,
    workDir: o.workDir || fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-')), exePath: 'C:\\Planwerk.exe', fetchImpl,
    variant: o.variant || 'portable', stateFile: o.stateFile,
  });
}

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

test('Gültiges Update wird geladen und geprüft', async () => {
  const exe = crypto.randomBytes(300000);
  const u = updater(release('1.0.1', exe));
  const s = await u.check();
  assert.equal(s.status, 'ready', s.error);
  assert.ok(fs.readFileSync(u.readyFile).equals(exe));
});

test('Manipulierte .exe wird verworfen', async () => {
  const u = updater(release('1.0.1', crypto.randomBytes(5000), { tamper: true }));
  const s = await u.check();
  assert.equal(s.status, 'error');
  assert.match(s.error, /Prüfsumme/);
  assert.equal(u.readyFile, null);
});

test('Fremd signiertes Update wird verworfen', async () => {
  const evil = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const u = updater(release('1.0.1', crypto.randomBytes(5000), { key: evil }));
  const s = await u.check();
  assert.equal(s.status, 'error');
  assert.match(s.error, /Signatur/);
});

test('Ältere oder gleiche Version wird nicht installiert (kein Downgrade)', async () => {
  const u = updater(release('1.0.0', crypto.randomBytes(5000)), '1.0.0');
  assert.equal((await u.check()).status, 'uptodate');
  const v = updater(release('0.9.0', crypto.randomBytes(5000)), '1.0.0');
  assert.equal((await v.check()).status, 'uptodate');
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

test('Installierte Version lädt den Installer', async () => {
  const exe = crypto.randomBytes(3000);
  const setup = crypto.randomBytes(7000);
  const u = updater(release('1.1.0', exe, { setup }), '1.0.1', { variant: 'installed' });
  const s = await u.check();
  assert.equal(s.status, 'ready', s.error);
  assert.ok(fs.readFileSync(u.readyFile).equals(setup));
  assert.match(path.basename(u.readyFile), /Setup/);
});

test('Nach Neustart: fertiger Download wird wiederverwendet (kein neuer Download)', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-'));
  const stateFile = path.join(workDir, 'state.json');
  const exe = crypto.randomBytes(4000);
  const first = updater(release('1.1.0', exe), '1.0.1', { workDir, stateFile });
  assert.equal((await first.check()).status, 'ready');
  const calls = [];
  const second = updater(release('1.1.0', exe, { counter: calls }), '1.0.1', { workDir, stateFile });
  second.restore();
  assert.equal(second.state.status, 'ready');
  assert.ok(second.readyFile);
  assert.equal((await second.check()).status, 'ready');
  assert.equal(calls.length, 0, 'keine Anfrage an GitHub');
  // Manipulierte Datei auf der Platte wird nicht verwendet
  fs.appendFileSync(second.readyFile, 'x');
  const third = updater(release('1.1.0', exe), '1.0.1', { workDir, stateFile });
  third.restore();
  assert.notEqual(third.state.status, 'ready');
});

test('Installation erkannt: Erfolg und Fehlschlag (max. 3 Versuche)', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-'));
  const stateFile = path.join(workDir, 'state.json');
  // Erfolg: Version läuft
  fs.writeFileSync(stateFile, JSON.stringify({ pending: { version: '1.1.0', from: '1.0.1' } }));
  const ok = updater(async () => new Response('', { status: 404 }), '1.1.0', { workDir, stateFile });
  ok.restore();
  assert.equal(ok.state.installed.version, '1.1.0');
  assert.ok(!JSON.parse(fs.readFileSync(stateFile, 'utf8')).pending);
  // Fehlschlag: alte Version läuft noch
  for (let i = 1; i <= 3; i++) {
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    st.pending = { version: '1.2.0', from: '1.1.0' };
    fs.writeFileSync(stateFile, JSON.stringify(st));
    const u = updater(async () => new Response('', { status: 404 }), '1.1.0', { workDir, stateFile });
    u.restore();
    assert.equal(u.state.failed.attempts, i);
    u.state.version = '1.2.0';
    assert.equal(u.autoInstallAllowed(), i < 3, `Versuch ${i}`);
  }
});

test('Installations-Skripte sind reines ASCII (PowerShell 5.1)', () => {
  for (const s of [PORTABLE_SCRIPT, INSTALLED_SCRIPT]) assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(s));
  assert.match(INSTALLED_SCRIPT, /\/S/);
  assert.match(INSTALLED_SCRIPT, /wiederhergestellt/);
});

test('Planwerk 1.0.x (Prüfcode aus 1.0.1) nimmt das neue Manifest an', () => {
  const v101 = require('./fixtures/update-manifest-1.0.1');
  const exe = crypto.randomBytes(100);
  const m = signManifest({ app: 'planwerk', version: '1.1.0', file: 'Planwerk-1.1.0-portable.exe', size: 100, sha512: sha(exe), setupFile: 'Planwerk-Setup-1.1.0.exe', setupSize: 50, setupSha512: sha(exe.subarray(0, 50)), releasedAt: '2026-12-03T12:00:00Z', notes: 'Neu: Anhänge, Echtzeit-Notizen' }, PRIV);
  assert.strictEqual(v101.verifyManifest(m, PUB), true);
  assert.strictEqual(v101.verifyManifest({ ...m, sha512: sha(Buffer.from('x')) }, PUB), false);
  assert.strictEqual(v101.verifyManifest({ ...m, version: '9.9.9' }, PUB), false);
  assert.strictEqual(v101.verifyManifest({ ...m, notes: 'anders' }, PUB), false);
});

test('Installation starten: Startskript, Angaben als JSON, ohne Rückmeldung bleibt die App offen', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-'));
  const ready = path.join(workDir, 'Planwerk-1.1.0.exe');
  fs.writeFileSync(ready, 'x');
  const exePath = 'C:\\Users\\Jürg\\Planwerk für mich\\Planwerk.exe';
  const calls = [];
  const make = (impl) => {
    const u = new Updater({ repo: '2014patrick/planwerk', currentVersion: '1.0.1', publicKeyPem: PUB, workDir, exePath, fetchImpl: null, variant: 'portable', platform: 'win32', spawnSyncImpl: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return impl(); } });
    u.readyFile = ready;
    u.state.version = '1.1.0';
    return u;
  };
  const stateFile = path.join(workDir, 'update-state.json');
  const ok = make(() => ({ status: 0, stdout: 'PLANWERK-UPDATE-PID=4242\r\n', stderr: '' }));
  assert.strictEqual(ok.install({ relaunch: false }), true);
  assert.strictEqual(ok.state.status, 'installing');
  const c = calls[0];
  assert.match(c.cmd, /powershell\.exe$/i);
  assert.deepStrictEqual(c.args.slice(-2), ['-File', path.join(workDir, 'start-update.ps1')]);
  assert.ok(c.opts.windowsHide && !c.opts.detached && c.opts.timeout > 0, 'nicht «detached» (PowerShell bekäme keine Konsole)');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(workDir, 'apply-update.json'), 'utf8')),
    { waitPid: process.pid, target: exePath, source: ready, version: '1.1.0', relaunch: '0' });
  for (const f of ['apply-update.ps1', 'start-update.ps1']) assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(fs.readFileSync(path.join(workDir, f), 'utf8')), f);
  assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).pending);
  // Startskript meldet keine Prozess-ID → App bleibt offen, Hinweis, kein «pending»
  const bad = make(() => ({ status: 1, stdout: '', stderr: 'Start-Process : Zugriff verweigert\r\n' }));
  assert.strictEqual(bad.install(), false);
  assert.strictEqual(bad.state.status, 'ready');
  assert.match(bad.state.error, /Zugriff verweigert/);
  assert.ok(!JSON.parse(fs.readFileSync(stateFile, 'utf8')).pending);
  for (const impl of [() => null, () => { throw new Error('ENOENT'); }, () => ({ error: new Error('Zeitüberschreitung') })]) {
    const u = make(impl);
    assert.strictEqual(u.install(), false);
    assert.strictEqual(u.state.status, 'ready');
  }
  // Nicht unter Windows oder ohne fertigen Download: nichts tun
  const n = calls.length;
  const linux = new Updater({ repo: 'a/b', currentVersion: '1.0.1', publicKeyPem: PUB, workDir, exePath, fetchImpl: null, variant: 'portable', platform: 'linux', spawnSyncImpl: () => { throw new Error('darf nicht'); } });
  linux.readyFile = ready;
  assert.strictEqual(linux.install(), false);
  assert.strictEqual(calls.length, n);
});
