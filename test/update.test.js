'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { signManifest, verifyManifest, compareVersions } = require('../electron/update-manifest');
const { Updater } = require('../electron/updater');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' });

function release(version, exe, { tamper = false, key = PRIV } = {}) {
  const manifest = signManifest({
    app: 'planwerk', version, file: `Planwerk-${version}-portable.exe`, size: exe.length,
    sha512: crypto.createHash('sha512').update(exe).digest('base64'), releasedAt: '2026-11-28T12:00:00Z', notes: 'Neu',
  }, key);
  const served = tamper ? Buffer.concat([exe.subarray(0, -1), Buffer.from([exe[exe.length - 1] ^ 1])]) : exe;
  const base = 'https://github.com/2014patrick/planwerk/releases/download/v' + version;
  return async (url) => {
    if (url.startsWith('https://api.github.com/')) {
      return new Response(JSON.stringify({ tag_name: 'v' + version, assets: [
        { name: 'latest.json', browser_download_url: `${base}/latest.json` },
        { name: manifest.file, browser_download_url: `${base}/${manifest.file}` },
      ] }), { status: 200 });
    }
    if (url.endsWith('latest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
    if (url.endsWith('.exe')) return new Response(served, { status: 200 });
    return new Response('nope', { status: 404 });
  };
}

function updater(fetchImpl, current = '1.0.0') {
  return new Updater({
    repo: '2014patrick/planwerk', currentVersion: current, publicKeyPem: PUB,
    workDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upd-')), exePath: 'C:\\Planwerk.exe', fetchImpl,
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
