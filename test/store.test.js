// Microsoft Store (ab 1.5.0) und Datenordner im Benutzerordner – ohne Electron prüfbar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Windows-Checkout mit CRLF: wie unter Linux vergleichen
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

test('Store-Paket: AppX-Ziel, Manifest aus dem Kern (Alias, planwerk://, Autostart-Aufgabe), Bilder', () => {
  const yml = read('electron-builder.yml');
  assert.match(yml, /\nappx:\n  artifactName: Planwerk-Store-\$\{arch\}\.\$\{ext\}\n  customManifestPath: appx-manifest\.xml\n  identityName: SphereInteractive\.Planwerk\n  publisher: CN=99284301-38C6-45B5-9F9A-A3E4F61ED54B\n/);
  const m = read('build/appx-manifest.xml');
  assert.match(m, /Erzeugt von sphere-core scripts\/store-manifest\.mjs \(planwerk\)/);
  assert.match(m, /Alias="sphere-planwerk\.exe"/);
  assert.match(m, /<uap3:Protocol Name="planwerk" Parameters="-- &quot;%1&quot;">/);
  assert.match(m, /<desktop:StartupTask TaskId="PlanwerkAutostart" Enabled="false" DisplayName="Planwerk" \/>/);
  // Start über die Autostart-Aufgabe wie über HKCU\…\Run: mit «--autostart» (unauffällig, ab Windows 10 2004)
  assert.match(m, /Category="windows\.startupTask"[^>]*uap10:Parameters="--autostart">/);
  for (const b of ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png', 'Wide310x150Logo.png']) assert.ok(fs.existsSync(path.join(ROOT, 'build/appx', b)), b);
  assert.match(read('package.json'), /"dist:store": "vite build && electron-builder --win appx --x64 --arm64 --publish never"/);
});

test('Store-Variante: kein eigener Updater, kein Registry-Autostart, Selbsttest kennt «store»', () => {
  const src = read('electron/main.js');
  assert.match(src, /const VARIANT = MODE\.kind === 'store' \? 'store' :/);
  assert.match(src, /async function initUpdater\(\) \{\n  if \(VARIANT === 'store'\) \{\n    \/\/[^\n]*\n    updater = null;/);
  assert.match(src, /if \(VARIANT === 'dev' \|\| VARIANT === 'store' \|\| !EXE_PATH \|\| process\.platform !== 'win32'\) return;\n  try \{\n    app\.setLoginItemSettings/);
  assert.match(src, /if \(VARIANT === 'store' && own\.art !== 'store'\)/);
  const ui = read('src/components/Settings.jsx');
  assert.match(ui, /Updates kommen über den Microsoft Store\./);
  assert.match(ui, /store: 'Microsoft Store'/);
  const wf = read('.github/workflows/release.yml');
  assert.match(wf, /npx electron-builder --win appx --x64 --arm64 --publish never/);
  assert.doesNotMatch(wf, /--repo "\$NEU_REPO"[^\n]*appx/, 'Store-Pakete nie nach planwerk-releases');
});

test('Datenordner: Standard im Benutzerordner, einmal geprüft aus %APPDATA%\\Planwerk\\data übernommen', () => {
  const src = read('electron/main.js');
  assert.match(src, /DATEN_UMZUG = vb\.datenOrdnerBereitstellenSync\(\{ name: 'Planwerk', von: app\.getPath\('userData'\), eintraege: \['data'\] \}\);/);
  assert.match(src, /return DATEN_UMZUG\.neu \? path\.join\(DATEN_UMZUG\.ordner, 'data'\) : APPDATA_DATA_DIR;/);
  assert.match(src, /let dir = STANDARD_DATA_DIR;/);
  // echter Umzug mit der Kopie des Kerns
  const vb = require(path.join(ROOT, 'vendor/sphere-core/electron/suite/index.cjs'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-daten-'));
  const ud = path.join(home, 'AppData', 'Roaming', 'Planwerk');
  fs.mkdirSync(path.join(ud, 'data', 'blobs'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'data', 'core.sbx'), 'kern');
  fs.writeFileSync(path.join(ud, 'data', 'blobs', 'b'), 'blob');
  fs.mkdirSync(path.join(ud, 'GPUCache'));
  const r = vb.datenOrdnerBereitstellenSync({ name: 'Planwerk', von: ud, eintraege: ['data'], o: { plattform: process.platform, home, env: {} } });
  assert.equal(r.status, 'umgezogen');
  assert.equal(fs.readFileSync(path.join(r.ordner, 'data', 'core.sbx'), 'utf8'), 'kern');
  assert.equal(fs.readFileSync(path.join(r.ordner, 'data', 'blobs', 'b'), 'utf8'), 'blob');
  assert.ok(!fs.existsSync(path.join(r.ordner, 'GPUCache')));
  assert.equal(fs.readFileSync(path.join(ud, 'data', 'core.sbx'), 'utf8'), 'kern', 'alter Ort bleibt');
});
