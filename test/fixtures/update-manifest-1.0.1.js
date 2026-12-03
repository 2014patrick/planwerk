// Unveränderte Kopie von electron/update-manifest.js aus Planwerk 1.0.1 (Commit f0cc52d).
// So prüfen alle installierten 1.0.x-Versionen ein Update. Nicht ändern –
// die Tests und scripts/verify-release.js stellen damit sicher, dass 1.0.x
// jedes neue Release weiterhin annimmt.
'use strict';
/**
 * Signiertes Update-Manifest (latest.json im GitHub-Release).
 * Wird vom Build-Skript erzeugt und von der App geprüft.
 */
const crypto = require('crypto');

const FIELDS = ['app', 'version', 'file', 'size', 'sha512', 'releasedAt', 'notes'];

function canonical(m) {
  return ['planwerk-update-v1', ...FIELDS.map((f) => String(m[f] ?? ''))].join('\n');
}

function signManifest(manifest, privateKeyPem) {
  const key = crypto.createPrivateKey(privateKeyPem);
  const signature = crypto.sign(null, Buffer.from(canonical(manifest), 'utf8'), key).toString('base64');
  return { ...manifest, signature };
}

function verifyManifest(manifest, publicKeyPem) {
  if (!manifest || typeof manifest !== 'object') return false;
  if (manifest.app !== 'planwerk') return false;
  if (typeof manifest.signature !== 'string' || manifest.signature.length > 200) return false;
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) return false;
  if (!/^[A-Za-z0-9._-]{1,120}\.exe$/.test(manifest.file || '')) return false;
  if (!Number.isInteger(manifest.size) || manifest.size <= 0 || manifest.size > 1024 * 1024 * 1024) return false;
  if (typeof manifest.sha512 !== 'string' || Buffer.from(manifest.sha512, 'base64').length !== 64) return false;
  try {
    return crypto.verify(null, Buffer.from(canonical(manifest), 'utf8'), crypto.createPublicKey(publicKeyPem), Buffer.from(manifest.signature, 'base64'));
  } catch {
    return false;
  }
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
