#!/usr/bin/env node
'use strict';
/**
 * Erstellt release/latest.json für die automatische Aktualisierung und
 * signiert es mit dem privaten Ed25519-Schlüssel.
 *
 * Schlüssel: Umgebungsvariable UPDATE_SIGNING_KEY (PEM-Inhalt, GitHub-Secret)
 *            oder UPDATE_SIGNING_KEY_FILE (Pfad zur PEM-Datei, lokal).
 * Notizen:   RELEASE_NOTES oder Datei release-notes.md (optional).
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
const dir = path.join(root, 'release');
const file = `Planwerk-${pkg.version}-portable.exe`;
const full = path.join(dir, file);
if (!fs.existsSync(full)) fail(`${file} nicht gefunden – zuerst «npm run dist» ausführen.`);

let keyPem = process.env.UPDATE_SIGNING_KEY || '';
if (!keyPem && process.env.UPDATE_SIGNING_KEY_FILE) keyPem = fs.readFileSync(process.env.UPDATE_SIGNING_KEY_FILE, 'utf8');
if (!keyPem.includes('PRIVATE KEY')) fail('Kein Signaturschlüssel. GitHub-Secret UPDATE_SIGNING_KEY setzen.');

let notes = process.env.RELEASE_NOTES || '';
const notesFile = path.join(root, 'release-notes.md');
if (!notes && fs.existsSync(notesFile)) notes = fs.readFileSync(notesFile, 'utf8');

const buf = fs.readFileSync(full);
const manifest = {
  app: 'planwerk',
  version: pkg.version,
  file,
  size: buf.length,
  sha512: crypto.createHash('sha512').update(buf).digest('base64'),
  releasedAt: new Date().toISOString(),
  notes: notes.trim().slice(0, 4000),
};
const signed = signManifest(manifest, keyPem);
if (!verifyManifest(signed, publicKey)) {
  fail('Der Signaturschlüssel passt nicht zum öffentlichen Schlüssel in electron/update-key.js!');
}
fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(signed, null, 2));
console.log(`✔ latest.json signiert: Planwerk ${pkg.version}, ${(buf.length / 1024 / 1024).toFixed(1)} MB`);
