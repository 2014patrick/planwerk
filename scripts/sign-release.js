#!/usr/bin/env node
'use strict';
/**
 * Erstellt release/latest.json für die automatische Aktualisierung und
 * signiert es mit dem privaten Ed25519-Schlüssel.
 *
 * Enthält die portable .exe (Signatur v1, für Planwerk 1.0.x) und – falls
 * vorhanden – den Installer (Signatur v2 über beides, ab Planwerk 1.1).
 *
 * Schlüssel: Umgebungsvariable UPDATE_SIGNING_KEY (PEM-Inhalt, GitHub-Secret)
 *            oder UPDATE_SIGNING_KEY_FILE (Pfad zur PEM-Datei, lokal).
 * Notizen:   RELEASE_NOTES oder Datei release-notes.md (optional).
 * Benötigt keine npm-Pakete – läuft im eigenen Signier-Job ohne «npm ci».
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { signManifest, verifyManifest } = require('../electron/update-manifest');
const publicKey = require('../electron/update-key');
const pkg = require('../package.json');

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const root = path.join(__dirname, '..');
const dir = process.env.RELEASE_DIR || path.join(root, 'release');
const file = `Planwerk-${pkg.version}-portable.exe`;
const setupFile = `Planwerk-Setup-${pkg.version}.exe`;
if (!fs.existsSync(path.join(dir, file))) fail(`${file} nicht gefunden – zuerst «npm run dist» ausführen.`);
const hasSetup = fs.existsSync(path.join(dir, setupFile));
if (process.env.REQUIRE_SETUP === '1' && !hasSetup) fail(`${setupFile} nicht gefunden.`);

let keyPem = process.env.UPDATE_SIGNING_KEY || '';
if (!keyPem && process.env.UPDATE_SIGNING_KEY_FILE) keyPem = fs.readFileSync(process.env.UPDATE_SIGNING_KEY_FILE, 'utf8');
if (!keyPem.includes('PRIVATE KEY')) fail('Kein Signaturschlüssel. GitHub-Secret UPDATE_SIGNING_KEY setzen.');

let notes = process.env.RELEASE_NOTES || '';
const notesFile = path.join(root, 'release-notes.md');
if (!notes && fs.existsSync(notesFile)) notes = fs.readFileSync(notesFile, 'utf8');

const digest = (f) => {
  const buf = fs.readFileSync(path.join(dir, f));
  return { size: buf.length, sha512: crypto.createHash('sha512').update(buf).digest('base64') };
};
const exe = digest(file);
const manifest = {
  app: 'planwerk',
  version: pkg.version,
  file,
  size: exe.size,
  sha512: exe.sha512,
  ...(hasSetup ? (() => { const s = digest(setupFile); return { setupFile, setupSize: s.size, setupSha512: s.sha512 }; })() : {}),
  releasedAt: new Date().toISOString(),
  notes: notes.trim().slice(0, 4000),
};
const signed = signManifest(manifest, keyPem);
// Prüfen wie die Apps: 1.0.x (v1) und 1.1+ (v2, auch installiert)
const { signature2, setupFile: _f, setupSize: _s, setupSha512: _h, ...v1only } = signed;
if (verifyManifest(v1only, publicKey) !== 1) fail('Signatur v1 passt nicht zum öffentlichen Schlüssel in electron/update-key.js!');
if (hasSetup && verifyManifest(signed, publicKey, { requireSetup: true }) !== 2) fail('Signatur v2 passt nicht zum öffentlichen Schlüssel!');
fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(signed, null, 2));
console.log(`✔ latest.json signiert: Planwerk ${pkg.version}, portabel ${(exe.size / 1024 / 1024).toFixed(1)} MB${hasSetup ? `, Installer ${(manifest.setupSize / 1024 / 1024).toFixed(1)} MB` : ''}`);
