// Unveränderte Kopie von electron/update-manifest.js aus Planwerk 1.1.0 (Commit 3775d64, Tag v1.1.0).
// So prüfen alle installierten 1.1.0-Versionen ein Update. Nicht ändern –
// die Tests und scripts/verify-release.js stellen damit sicher, dass 1.1.0
// jedes neue Release weiterhin annimmt.
'use strict';
/**
 * Signiertes Update-Manifest (latest.json im GitHub-Release).
 * Wird vom Build-Skript erzeugt und von der App geprüft.
 *
 * signature  (v1): portable .exe – wird von Planwerk 1.0.x geprüft
 * signature2 (v2): portable .exe UND Installer – ab Planwerk 1.1
 */
const crypto = require('crypto');

const FIELDS_V1 = ['app', 'version', 'file', 'size', 'sha512', 'releasedAt', 'notes'];
const FIELDS_V2 = ['app', 'version', 'file', 'size', 'sha512', 'setupFile', 'setupSize', 'setupSha512', 'releasedAt', 'notes'];

function canonical(m, v = 1) {
  return v === 2
    ? ['planwerk-update-v2', ...FIELDS_V2.map((f) => String(m[f] ?? ''))].join('\n')
    : ['planwerk-update-v1', ...FIELDS_V1.map((f) => String(m[f] ?? ''))].join('\n');
}

function signManifest(manifest, privateKeyPem) {
  const key = crypto.createPrivateKey(privateKeyPem);
  const out = { ...manifest, signature: crypto.sign(null, Buffer.from(canonical(manifest, 1), 'utf8'), key).toString('base64') };
  if (manifest.setupFile) out.signature2 = crypto.sign(null, Buffer.from(canonical(manifest, 2), 'utf8'), key).toString('base64');
  return out;
}

const fileOk = (f) => /^[A-Za-z0-9._-]{1,120}\.exe$/.test(f || '');
const sizeOk = (n) => Number.isInteger(n) && n > 0 && n <= 1024 * 1024 * 1024;
const shaOk = (s) => typeof s === 'string' && Buffer.from(s, 'base64').length === 64;

function verifySig(manifest, publicKeyPem, v) {
  const sig = v === 2 ? manifest.signature2 : manifest.signature;
  if (typeof sig !== 'string' || sig.length > 200) return false;
  try {
    return crypto.verify(null, Buffer.from(canonical(manifest, v), 'utf8'), crypto.createPublicKey(publicKeyPem), Buffer.from(sig, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Prüft das Manifest. Mit { requireSetup: true } muss es den Installer enthalten
 * und mit Signatur v2 unterschrieben sein.
 * @returns {false | 1 | 2}  geprüfte Version der Signatur
 */
function verifyManifest(manifest, publicKeyPem, { requireSetup = false } = {}) {
  if (!manifest || typeof manifest !== 'object') return false;
  if (manifest.app !== 'planwerk') return false;
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) return false;
  if (!fileOk(manifest.file) || !sizeOk(manifest.size) || !shaOk(manifest.sha512)) return false;
  if (manifest.signature2 !== undefined || requireSetup) {
    // Ist v2 vorhanden, muss sie stimmen – eine ungültige v2 wird nie zugunsten von v1 ignoriert.
    if (!fileOk(manifest.setupFile) || !sizeOk(manifest.setupSize) || !shaOk(manifest.setupSha512)) return false;
    return verifySig(manifest, publicKeyPem, 2) ? 2 : false;
  }
  return verifySig(manifest, publicKeyPem, 1) ? 1 : false;
}

function compareVersions(a, b) {
  const pa = String(a).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

module.exports = { signManifest, verifyManifest, compareVersions, canonical };
