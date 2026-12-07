'use strict';
/**
 * Prüft, was in der gebauten app.asar steckt (sie ist für jeden lesbar):
 *   - Pflicht: Hauptprozess, Oberfläche, gemeinsamer Kern (Update, Tresor, Verbund, Fensterfarben)
 *   - Verboten: Notizen und Doku (*.md, docs/), Prüfskripte und Prüfsummen des Kerns (ci/, scripts/,
 *     SPHERE-CORE.json), Tests, Schlüssel, Quellkarten
 *
 *   node scripts/check-package.js release/win-unpacked/resources/app.asar
 *
 * Liest den Kopf der asar selbst (ohne Bibliothek). Exitcode 1 bei einem Fund.
 */
const fs = require('fs');

function listAsar(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 4) throw new Error('keine asar-Datei');
  const headerSize = buf.readUInt32LE(4);
  const len = buf.readUInt32LE(12);
  if (16 + len > 8 + headerSize || 8 + headerSize > buf.length) throw new Error('Kopf der asar ungültig');
  const header = JSON.parse(buf.subarray(16, 16 + len).toString('utf8'));
  const out = [];
  const walk = (node, prefix) => {
    for (const [name, e] of Object.entries(node.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (e.files) walk(e, p);
      else out.push(p);
    }
  };
  walk(header, '');
  return out;
}

const REQUIRED = [
  'package.json',
  'electron/main.js',
  'electron/preload.js',
  'electron/verbund.js',
  'electron/keys.js',
  'electron/secure-file.js',
  'electron/storage.js',
  'dist/renderer/index.html',
  'vendor/sphere-core/electron/update/index.cjs',
  'vendor/sphere-core/electron/update/helper.cjs',
  'vendor/sphere-core/electron/update/fs.cjs',
  'vendor/sphere-core/electron/vault/index.cjs',
  'vendor/sphere-core/electron/vault/format-planwerk.cjs',
  'vendor/sphere-core/electron/vault/device.cjs',
  'vendor/sphere-core/electron/suite/index.cjs',
  'vendor/sphere-core/electron/suite/verbund.cjs',
  'vendor/sphere-core/electron/suite/verknuepfung.cjs',
  'vendor/sphere-core/electron/suite/katalog.cjs',
  'vendor/sphere-core/electron/suite/katalog-schluessel.cjs',
  'vendor/sphere-core/design/darstellung.mjs',
  'vendor/sphere-core/design/tokens.cjs',
];

const FORBIDDEN = [
  [/(^|\/)[^/]*\.md$/i, 'Notiz/Doku (.md)'],
  [/(^|\/)docs\//, 'Doku-Ordner'],
  [/^vendor\/sphere-core\/(ci|scripts)\//, 'Prüfskripte des Kerns'],
  [/SPHERE-CORE\.json$/, 'Prüfsummen des Kerns'],
  [/^test\//, 'Tests'],
  [/^release-repo\//, 'Download-Seite'],
  [/\.(pem|key|pfx|p12)$/i, 'Schlüssel'],
  [/\.map$/, 'Quellkarte'],
  [/(^|\/)\.env$/, 'Umgebungsdatei'],
];

function checkFiles(files) {
  const problems = [];
  for (const p of REQUIRED) if (!files.includes(p)) problems.push(`fehlt: ${p}`);
  for (const f of files) {
    if (f.startsWith('node_modules/')) continue; // Laufzeit-Abhängigkeiten (ws, yjs, selfsigned) bringen eigene Dateien mit
    for (const [re, what] of FORBIDDEN) if (re.test(f)) problems.push(`${what}: ${f}`);
  }
  return problems;
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Aufruf: node scripts/check-package.js <app.asar>');
    process.exit(2);
  }
  const files = listAsar(file);
  const problems = checkFiles(files);
  console.log(`${files.length} Dateien in ${file}`);
  if (problems.length) {
    for (const p of problems) console.error(`✖ ${p}`);
    process.exit(1);
  }
  console.log('✔ Paketinhalt in Ordnung: Kern (Update, Tresor, Verbund) drin, keine Notizen, Prüfskripte, Tests oder Schlüssel');
}

module.exports = { listAsar, checkFiles, REQUIRED };
