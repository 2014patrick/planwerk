'use strict';
// Kleine Hilfen für Bytes: strenges Base64, Vergleich in konstanter Zeit, Überschreiben von Schlüsseln.

const crypto = require('node:crypto');
const { VaultError } = require('./errors.cjs');

const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const B64URL = /^[A-Za-z0-9_-]*$/;

/**
 * Base64 streng lesen (Buffer.from ignoriert ungültige Zeichen stillschweigend – hier nicht).
 * @param {unknown} s
 * @param {{ len?: number, min?: number, max?: number, what?: string }} [o]
 */
function fromB64(s, o = {}) {
  const what = o.what || 'Wert';
  const bad = (m) => new VaultError('CORRUPT', `${what} ${m}`, { reason: 'format' });
  if (typeof s !== 'string' || !B64.test(s)) throw bad('ist ungültig');
  const b = Buffer.from(s, 'base64');
  if (o.len !== undefined && b.length !== o.len) throw bad('hat die falsche Länge');
  if (o.min !== undefined && b.length < o.min) throw bad('ist zu kurz');
  if (o.max !== undefined && b.length > o.max) throw bad('ist zu lang');
  return b;
}

const toB64 = (b) => Buffer.from(b).toString('base64');

/** Base64url ohne Auffüllzeichen (PKCE, Kennungen). */
const toB64url = (b) => Buffer.from(b).toString('base64url');

function fromB64url(s, what = 'Wert') {
  if (typeof s !== 'string' || !B64URL.test(s)) throw new VaultError('CORRUPT', `${what} ist ungültig`, { reason: 'format' });
  return Buffer.from(s, 'base64url');
}

/** Vergleich zweier Puffer in konstanter Zeit (unterschiedliche Länge = ungleich). */
function equalBytes(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Schlüssel im Speicher überschreiben (best effort – Kopien in JS lassen sich nicht ausschliessen). */
function wipe(...bufs) {
  for (const b of bufs) if (Buffer.isBuffer(b)) b.fill(0);
}

module.exports = { fromB64, toB64, toB64url, fromB64url, equalBytes, wipe };
