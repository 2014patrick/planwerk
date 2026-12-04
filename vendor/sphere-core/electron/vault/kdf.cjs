'use strict';
// Schlüsselableitung aus Passwort oder Wiederherstellungsschlüssel: scrypt.
//
// Parameter stehen in den Dateien der Apps (Zenit: N=2^17, Mail: N=2^17, Planwerk: 2^16/2^17). Beim Lesen
// werden sie geprüft: eine manipulierte Datei darf weder schwache Parameter erzwingen noch die App mit
// riesigem Speicherbedarf lahmlegen. Erlaubt: N = 2^14 … 2^18, r = 8, p = 1 … 4, Schlüssellänge 32.

const crypto = require('node:crypto');
const { VaultError } = require('./errors.cjs');

const SCRYPT_DEFAULT = Object.freeze({ name: 'scrypt', N: 1 << 17, r: 8, p: 1, keyLen: 32 });
const MIN_N = 1 << 14;
const MAX_N = 1 << 18;
const MAXMEM = 512 * 1024 * 1024; // Obergrenze (N=2^18, r=8 braucht 256 MiB)

const isPow2 = (n) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;

/** true, wenn die scrypt-Parameter erlaubt sind (salt wird nicht geprüft). */
function isValidScrypt(k) {
  return (
    !!k &&
    k.name === 'scrypt' &&
    isPow2(k.N) &&
    k.N >= MIN_N &&
    k.N <= MAX_N &&
    k.r === 8 &&
    Number.isInteger(k.p) &&
    k.p >= 1 &&
    k.p <= 4 &&
    k.keyLen === 32
  );
}

/** Prüft die Parameter und gibt eine bereinigte Kopie zurück (ohne salt). */
function checkScrypt(k) {
  if (!isValidScrypt(k)) throw new VaultError('CORRUPT', 'Ungültige Schlüssel-Parameter', { reason: 'format' });
  return { name: 'scrypt', N: k.N, r: k.r, p: k.p, keyLen: k.keyLen };
}

/**
 * Geheimnis als Bytes: Text wird Unicode-normalisiert (Standard NFC, Planwerk-Export NFKC) und als UTF-8
 * kodiert, Bytes (z. B. ein dekodierter Wiederherstellungsschlüssel) bleiben unverändert.
 * @param {string|Buffer|Uint8Array} secret
 * @param {'NFC'|'NFKC'} [normalize]
 */
function secretBytes(secret, normalize = 'NFC') {
  if (typeof secret === 'string') return Buffer.from(secret.normalize(normalize), 'utf8');
  if (Buffer.isBuffer(secret) || secret instanceof Uint8Array) return Buffer.from(secret);
  throw new TypeError('Geheimnis muss Text oder Bytes sein');
}

/**
 * Leitet einen Schlüssel ab (asynchron, blockiert den Hauptprozess nicht).
 * @param {string|Buffer} secret
 * @param {Buffer} salt
 * @param {{ name:'scrypt', N:number, r:number, p:number, keyLen:number }} params
 * @param {{ normalize?: 'NFC'|'NFKC' }} [o]
 * @returns {Promise<Buffer>}
 */
async function deriveKey(secret, salt, params, o = {}) {
  const k = checkScrypt(params);
  if (!Buffer.isBuffer(salt) || salt.length < 16) throw new VaultError('CORRUPT', 'Salz fehlt oder ist zu kurz', { reason: 'format' });
  const input = secretBytes(secret, o.normalize || 'NFC');
  return new Promise((resolve, reject) => {
    crypto.scrypt(input, salt, k.keyLen, { N: k.N, r: k.r, p: k.p, maxmem: MAXMEM }, (err, key) => {
      input.fill(0);
      if (err) reject(err);
      else resolve(key);
    });
  });
}

module.exports = { SCRYPT_DEFAULT, MIN_N, MAX_N, isValidScrypt, checkScrypt, secretBytes, deriveKey };
