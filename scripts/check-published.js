#!/usr/bin/env node
'use strict';
/**
 * Prüft ein eben veröffentlichtes Release so, wie die Apps es sehen:
 *  - «neuestes Release» des Repos ist vX.Y.Z (danach fragt Planwerk)
 *  - latest.json, portable .exe und Installer haben dort genau die Grösse
 *    (und den SHA-256-Digest, falls GitHub ihn angibt) der geprüften Dateien in release/
 *  - latest.json lässt sich OHNE Anmeldung über die Download-Adresse laden
 *    (wie in der App), ist identisch und die Signatur gültig
 *
 *   node scripts/check-published.js <owner/repo>
 * Umgebung: V (Version, sonst package.json), GH_TOKEN (nur für die API-Abfrage).
 * Nur Node-Bordmittel, keine npm-Pakete.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { verifyManifest } = require('../electron/update-manifest');
const publicKeyPem = require('../electron/update-key');

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const repo = process.argv[2];
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '')) fail('Aufruf: node scripts/check-published.js <owner/repo>');
const V = process.env.V || require('../package.json').version;
const dir = process.env.RELEASE_DIR || path.join(__dirname, '..', 'release');
const files = [`Planwerk-${V}-portable.exe`, `Planwerk-Setup-${V}.exe`, 'latest.json'];
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(url) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Planwerk-Release-Pruefung' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

(async () => {
  let rel = null;
  for (let i = 0; i < 6; i++) {
    try {
      rel = await api(`https://api.github.com/repos/${repo}/releases/latest`);
      if (rel.tag_name === `v${V}`) break;
    } catch (e) {
      console.log(`… ${e.message}`);
    }
    await sleep(3000);
  }
  if (!rel || rel.tag_name !== `v${V}`) fail(`${repo}: neuestes Release ist ${rel ? rel.tag_name : 'keines'} statt v${V}`);
  if (rel.draft || rel.prerelease) fail(`${repo}: v${V} ist Entwurf oder Vorabversion`);

  for (const f of files) {
    const local = fs.readFileSync(path.join(dir, f));
    const asset = (rel.assets || []).find((a) => a.name === f);
    if (!asset) fail(`${repo}: ${f} fehlt im Release`);
    if (asset.size !== local.length) fail(`${repo}: ${f} hat die falsche Grösse (${asset.size} statt ${local.length})`);
    if (asset.digest && asset.digest !== `sha256:${sha256(local)}`) fail(`${repo}: ${f} weicht ab (${asset.digest})`);
    console.log(`✔ ${repo}: ${f} – ${local.length} Bytes`);
  }

  // Wie die App: latest.json über die Download-Adresse laden – ohne Anmeldung
  const asset = rel.assets.find((a) => a.name === 'latest.json');
  const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'Planwerk-Updater' } });
  if (!res.ok) fail(`${repo}: latest.json ohne Anmeldung nicht ladbar (HTTP ${res.status}) – ist das Repo öffentlich?`);
  const text = Buffer.from(await res.arrayBuffer());
  if (!text.equals(fs.readFileSync(path.join(dir, 'latest.json')))) fail(`${repo}: geladene latest.json weicht ab`);
  const m = JSON.parse(text.toString('utf8'));
  if (m.version !== V || verifyManifest(m, publicKeyPem, { requireSetup: true }) !== 2) fail(`${repo}: latest.json wird von Planwerk ${V} nicht angenommen`);
  console.log(`✔ ${repo}: v${V} ist das neueste Release, latest.json ohne Anmeldung ladbar und gültig signiert.`);
})().catch((e) => fail(e.message || String(e)));
