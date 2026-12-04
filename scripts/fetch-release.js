#!/usr/bin/env node
'use strict';
/**
 * Lädt eine veröffentlichte Planwerk-Version aus dem öffentlichen Repo 2014patrick/planwerk-releases und prüft sie
 * wie die App selbst: Signatur von latest.json (eingebauter öffentlicher Schlüssel, mit Installer), Version,
 * Dateinamen, Grösse und SHA-512 beider Dateien. Für den Windows-Test «Update von der veröffentlichten
 * Vorgängerversion» in .github/workflows/release.yml.
 *
 *   node scripts/fetch-release.js <version> <ordner>
 *     → <ordner>/Planwerk-Setup-<version>.exe und <ordner>/Planwerk-<version>-portable.exe
 *
 * Bricht bei jeder Abweichung ab (Exitcode 1). Nur Node-Bordmittel.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { verifyManifest } = require('../electron/update-manifest');
const publicKeyPem = require('../electron/update-key');

const REPO = '2014patrick/planwerk-releases';
const [version, outDir] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version || '') || !outDir) {
  console.error('Aufruf: node scripts/fetch-release.js <version> <ordner>');
  process.exit(2);
}
const base = `https://github.com/${REPO}/releases/download/v${version}/`;

async function get(name, max) {
  const res = await fetch(base + encodeURIComponent(name), { redirect: 'follow', signal: AbortSignal.timeout(10 * 60000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error(`${name}: zu gross (${buf.length} Bytes)`);
  return buf;
}

(async () => {
  const m = JSON.parse((await get('latest.json', 64 * 1024)).toString('utf8'));
  if (verifyManifest(m, publicKeyPem, { requireSetup: true }) !== 2) throw new Error('Signatur von latest.json ungültig');
  if (m.app !== 'planwerk' || m.version !== version) throw new Error(`latest.json gehört zu ${m.app} ${m.version}, nicht zu Planwerk ${version}`);
  const files = [[m.setupFile, m.setupSize, m.setupSha512, `Planwerk-Setup-${version}.exe`], [m.file, m.size, m.sha512, `Planwerk-${version}-portable.exe`]];
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, size, sha512, expected] of files) {
    if (name !== expected) throw new Error(`Unerwarteter Dateiname im Manifest: ${name}`);
    const buf = await get(name, 600e6);
    const sum = crypto.createHash('sha512').update(buf).digest('base64');
    if (buf.length !== size || sum !== sha512) throw new Error(`${name}: Grösse oder SHA-512 weicht vom signierten Manifest ab`);
    fs.writeFileSync(path.join(outDir, name), buf);
    console.log(`✔ ${name} – ${buf.length} Bytes, SHA-256 ${crypto.createHash('sha256').update(buf).digest('hex')} (signiert)`);
  }
})().catch((e) => {
  console.error(`FEHLER: ${e.message}`);
  process.exit(1);
});
