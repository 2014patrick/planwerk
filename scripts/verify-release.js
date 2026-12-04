#!/usr/bin/env node
'use strict';
/**
 * Prüft release/latest.json und die beiden .exe so, wie es die Apps tun –
 * nach dem Signieren und vor dem Veröffentlichen (und vor dem Übernehmen
 * eines Releases aus planwerk-releases ins alte Repo):
 *  - diese Version portabel und installiert (Signatur v2 inkl. Installer)
 *  - Planwerk 1.1.0 mit dem unveränderten Prüfcode aus 1.1.0 (Signatur v2)
 *  - Planwerk 1.0.x mit dem unveränderten Prüfcode aus 1.0.1 (Signatur v1)
 *  - Version, Dateinamen, Grösse und SHA-512 beider Dateien
 *  - Gegenprobe: ein verändertes Manifest muss abgelehnt werden
 * Nur Node-Bordmittel, keine npm-Pakete.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { verifyManifest } = require('../electron/update-manifest');
const v101 = require('../test/fixtures/update-manifest-1.0.1');
const v110 = require('../test/fixtures/update-manifest-1.1.0');
const publicKeyPem = require('../electron/update-key');
const pkg = require('../package.json');

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const dir = process.env.RELEASE_DIR || path.join(__dirname, '..', 'release');
const m = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
const V = pkg.version;

if (m.app !== 'planwerk') fail('app ≠ planwerk');
if (m.version !== V) fail(`Version im Manifest (${m.version}) ≠ package.json (${V})`);
if (m.file !== `Planwerk-${V}-portable.exe`) fail(`Dateiname portabel: ${m.file}`);
if (m.setupFile !== `Planwerk-Setup-${V}.exe`) fail(`Dateiname Installer: ${m.setupFile}`);

const sha512 = (file) => {
  const h = crypto.createHash('sha512');
  h.update(fs.readFileSync(file));
  return h.digest('base64');
};
for (const [file, size, hash] of [[m.file, m.size, m.sha512], [m.setupFile, m.setupSize, m.setupSha512]]) {
  const full = path.join(dir, file);
  if (!fs.existsSync(full)) fail(`${file} fehlt`);
  if (fs.statSync(full).size !== size) fail(`Grösse von ${file} passt nicht zum Manifest`);
  if (sha512(full) !== hash) fail(`SHA-512 von ${file} passt nicht zum Manifest`);
}

if (verifyManifest(m, publicKeyPem, { requireSetup: true }) !== 2) fail(`Planwerk ${V} (installiert) würde das Update ablehnen`);
if (verifyManifest(m, publicKeyPem) !== 2) fail(`Planwerk ${V} (portabel) würde das Update ablehnen`);
if (v110.verifyManifest(m, publicKeyPem, { requireSetup: true }) !== 2) fail('Planwerk 1.1.0 (installiert) würde das Update ablehnen');
if (v110.verifyManifest(m, publicKeyPem) !== 2) fail('Planwerk 1.1.0 (portabel) würde das Update ablehnen');
if (v101.verifyManifest(m, publicKeyPem) !== true) fail('Planwerk 1.0.x würde das Update ablehnen');

const other = crypto.createHash('sha512').update('anders').digest('base64');
for (const bad of [{ ...m, sha512: other }, { ...m, setupSha512: other }, { ...m, version: '99.0.0' }]) {
  if (verifyManifest(bad, publicKeyPem, { requireSetup: true })) fail(`Gegenprobe: verändertes Manifest wurde von ${V} angenommen`);
  if (v110.verifyManifest(bad, publicKeyPem, { requireSetup: true })) fail('Gegenprobe: verändertes Manifest wurde von 1.1.0 angenommen');
}
if (v101.verifyManifest({ ...m, sha512: other }, publicKeyPem)) fail('Gegenprobe: verändertes Manifest wurde von 1.0.x angenommen');

console.log(`✔ Planwerk ${V}: Signatur gültig für 1.0.x, 1.1.0 und ${V} (portabel und installiert), Grösse und SHA-512 beider Dateien stimmen.`);
