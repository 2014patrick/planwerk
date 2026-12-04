'use strict';
// Tresor: Planwerk 1.2.0 ↔ diese Version in beide Richtungen (Schlüssel, Hülle, Dateien, Anhänge, Journal,
// Sicherungen, Passwort-Sicherungen). 1.2.0 = der echte Code aus v1.2.0 (test/fixtures/planwerk-1.2.0, Prüfsummen
// unten). Mit echtem Electron safeStorage (unter Windows DPAPI): test/electron/tresor-rueckweg.js, hier mit
// PLANWERK_TEST_ELECTRON=1 (Windows-Lauf im Release-Workflow).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { tresorRueckweg, fakeSafeStorage, ALT } = require('./support/tresor-rueckweg');

const ROOT = path.resolve(__dirname, '..');
// Zeilenenden vereinheitlicht (Windows-Checkout mit CRLF) – wie die Prüfung der Kern-Kopie
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).digest('hex');

const VORLAGE = {
  'blobs.js': 'd4e2bbd9332b2a943d600a15f9d2c29a74a19e967dd7d34174831bbb81215521',
  'export.js': '82483fa5b24aad2937b9694bae526b8f43d3edbaf06f7bbb4371948e6a758904',
  'keys.js': 'a0312bb3846d252219e1b5b2ff2293efe5421e7bb22db16f8e845e4ef7c0897c',
  'secure-file.js': '8ce77b199634c8116cc3b7e2d89ce0cc3d783d5a5c4b749dbe2a451e22e7936d',
  'storage.js': '43696aef6e74a6bbb08586ab0e347a6d670a2c2053900f3204b2c45751838a2c',
};

test('Vorlage = unveränderter Code von Planwerk 1.2.0 (git show v1.2.0:electron/…)', () => {
  for (const [f, h] of Object.entries(VORLAGE)) assert.strictEqual(sha(path.join(ALT, f)), h, f);
});

test('Vorlage stimmt mit dem Tag v1.2.0 überein (nur mit Git-Verlauf)', (t) => {
  let tag = null;
  try { tag = execFileSync('git', ['rev-parse', '--verify', '-q', 'v1.2.0^{commit}'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* kein Verlauf */ }
  if (!tag) return t.skip('Tag v1.2.0 nicht vorhanden (flacher Checkout)');
  const show = (f) => execFileSync('git', ['show', `v1.2.0:${f}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).replace(/\r\n/g, '\n');
  for (const f of Object.keys(VORLAGE)) assert.strictEqual(fs.readFileSync(path.join(ALT, f), 'utf8').replace(/\r\n/g, '\n'), show(`electron/${f}`), f);
  // Schlüssel laden/speichern: wörtlich aus main.js von v1.2.0
  const main = show('electron/main.js');
  const snippet = fs.readFileSync(path.join(ALT, 'schluessel.js'), 'utf8').replace(/\r\n/g, '\n').split('// ---- ab hier wörtlich aus v1.2.0 electron/main.js ----\n')[1].split('  // ---- Ende ----')[0];
  assert.ok(main.includes(snippet.trimEnd()), 'loadKey/storeKey wie in v1.2.0');
});

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('Rückweg 1.2.0 → diese Version → 1.2.0 → diese Version (Windows-Schutz nachgebildet)', async () => {
  const r = await tresorRueckweg({ dir: path.join(tmp('pw-rueck-'), 'data'), safeStorage: fakeSafeStorage(), platform: 'win32', expectProtected: true });
  assert.strictEqual(r.steps.length, 7);
});

test('Rückweg ohne Windows-Schutz (key.raw wie bisher)', async () => {
  const r = await tresorRueckweg({ dir: path.join(tmp('pw-rueck-raw-'), 'data'), safeStorage: fakeSafeStorage({ available: false }), platform: 'win32', expectProtected: false });
  assert.strictEqual(r.steps.length, 7);
});

test('key.bin eines anderen Windows-Kontos: diese Version meldet «KEY» wie 1.2.0 (→ Wiederherstellung)', async () => {
  const { createKeyStore } = require('../electron/schluessel');
  const dir = path.join(tmp('pw-fremd-'), 'data');
  const a = createKeyStore({ dir, safeStorage: fakeSafeStorage({ prefix: 'KONTO-A:' }), hasData: () => false, platform: 'win32' });
  await a.loadKey();
  const b = createKeyStore({ dir, safeStorage: fakeSafeStorage({ prefix: 'KONTO-B:' }), hasData: () => true, platform: 'win32' });
  await assert.rejects(() => b.loadKey(), (e) => e.code === 'KEY' && /anderen Windows-Konto/.test(e.message));
  // beschädigt (falsche Länge)
  fs.writeFileSync(path.join(dir, 'key.bin'), Buffer.from('KONTO-B:' + Buffer.alloc(5).toString('base64')));
  await assert.rejects(() => b.loadKey(), (e) => e.code === 'KEY' && /beschädigt/.test(e.message));
  // Daten ohne Schlüssel
  fs.rmSync(path.join(dir, 'key.bin'));
  await assert.rejects(() => b.loadKey(), (e) => e.code === 'KEY' && /fehlt/.test(e.message));
  // Wiederherstellung bindet neu an Konto B (mit Gegenprobe) – danach lesbar, key.raw entfernt
  const key = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, 'key.raw'), key);
  assert.deepStrictEqual(await b.storeKey(key), { protected: true });
  assert.ok(!fs.existsSync(path.join(dir, 'key.raw')));
  assert.ok((await b.loadKey()).key.equals(key));
});

test('Mit echtem Electron safeStorage (nur mit PLANWERK_TEST_ELECTRON=1)', { timeout: 300000 }, (t) => {
  if (process.env.PLANWERK_TEST_ELECTRON !== '1') return t.skip('PLANWERK_TEST_ELECTRON nicht gesetzt');
  // Pfad wie «npx electron»: das Paket lädt das Programm beim ersten Aufruf (seit Electron 45 kein postinstall mehr)
  const bin = require('electron');
  assert.ok(typeof bin === 'string' && fs.existsSync(bin), `Electron fehlt: ${bin}`);
  const out = path.join(tmp('pw-rueck-el-'), 'ergebnis.json');
  const args = [path.join(ROOT, 'test', 'electron', 'tresor-rueckweg.js')];
  if (process.platform === 'linux' && process.getuid && process.getuid() === 0) args.unshift('--no-sandbox');
  const r = spawnSync(bin, args, { env: { ...process.env, PLANWERK_TEST_OUT: out, ELECTRON_ENABLE_LOGGING: '1' }, encoding: 'utf8', timeout: 240000 });
  if (r.stdout) console.log(r.stdout.slice(-4000));
  if (r.stderr) console.log(r.stderr.slice(-4000));
  assert.ok(fs.existsSync(out), `kein Ergebnis (Exit ${r.status})`);
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  console.log(JSON.stringify(res, null, 2));
  assert.strictEqual(res.ok, true, res.error);
  if (process.platform === 'win32') assert.strictEqual(res.protected, true, 'unter Windows mit DPAPI (key.bin)');
  assert.strictEqual(res.steps.length, 7);
});
