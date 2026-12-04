'use strict';
// Verschlüsseln und Entschlüsseln mit Integritätsprüfung: AES-256-GCM (12 Byte IV, 16 Byte Prüfwert).
//
// Gemeinsames Rahmenformat aller drei Apps:   <Kennung> | IV(12) | TAG(16) | Geheimtext
//   Zenit daten.bin      Kennung «SKV1»,          AAD «zenit:daten:v1»
//   Mail Dateien         Kennung «MAIL1»,         AAD = Name des Eintrags (z. B. «json:accounts»)
//   Planwerk *.sbx       Kennung «PLWK» + 0x01,   AAD «planwerk:<name>»
// Die AAD (Zusatzdaten) bindet den Inhalt an seinen Zweck: eine Datei lässt sich nicht unbemerkt gegen eine
// andere austauschen. Jede Verschlüsselung bekommt einen neuen, zufälligen IV.

const crypto = require('node:crypto');
const { VaultError } = require('./errors.cjs');
const { fromB64, toB64 } = require('./bytes.cjs');

const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const EMPTY = Buffer.alloc(0);

const asBytes = (x) => (x === undefined || x === null ? EMPTY : typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x));

function checkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_LEN) throw new VaultError('CORRUPT', 'Ungültiger Schlüssel (256 Bit erwartet)');
}

/**
 * Verschlüsselt → Kennung | IV | TAG | Geheimtext.
 * @param {Buffer} key 32 Byte
 * @param {Buffer|string} plaintext
 * @param {{ aad?: Buffer|string, prefix?: Buffer|string }} [o]
 */
function seal(key, plaintext, o = {}) {
  checkKey(key);
  const iv = crypto.randomBytes(IV_LEN);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(asBytes(o.aad));
  const ct = Buffer.concat([c.update(asBytes(plaintext)), c.final()]);
  return Buffer.concat([asBytes(o.prefix), iv, c.getAuthTag(), ct]);
}

/**
 * Entschlüsselt und prüft. Wirft VaultError('CORRUPT') bei falscher Kennung, zu kurzen Daten, falschem
 * Schlüssel oder veränderten Daten (GCM unterscheidet die letzten beiden nicht).
 * @param {Buffer} key
 * @param {Buffer} data
 * @param {{ aad?: Buffer|string, prefix?: Buffer|string, what?: string }} [o]
 */
function open(key, data, o = {}) {
  checkKey(key);
  const prefix = asBytes(o.prefix);
  const what = o.what || 'Datei';
  if (!Buffer.isBuffer(data) || data.length < prefix.length + IV_LEN + TAG_LEN || !data.subarray(0, prefix.length).equals(prefix)) {
    throw new VaultError('CORRUPT', `${what} ist beschädigt oder hat ein unbekanntes Format`, { reason: 'format' });
  }
  const iv = data.subarray(prefix.length, prefix.length + IV_LEN);
  const tag = data.subarray(prefix.length + IV_LEN, prefix.length + IV_LEN + TAG_LEN);
  const ct = data.subarray(prefix.length + IV_LEN + TAG_LEN);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(asBytes(o.aad));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]);
  } catch (e) {
    throw new VaultError('CORRUPT', `${what} konnte nicht entschlüsselt werden (falscher Schlüssel oder beschädigt)`, { cause: e, reason: 'auth' });
  }
}

/** JSON verschlüsseln (UTF-8). */
function sealJson(key, value, o = {}) {
  const plain = Buffer.from(JSON.stringify(value), 'utf8');
  try {
    return seal(key, plain, o);
  } finally {
    plain.fill(0);
  }
}

/** JSON entschlüsseln; unlesbares JSON gilt als beschädigt. */
function openJson(key, data, o = {}) {
  const plain = open(key, data, o);
  try {
    return JSON.parse(plain.toString('utf8'));
  } catch (e) {
    throw new VaultError('CORRUPT', `${o.what || 'Datei'} ist beschädigt`, { cause: e, reason: 'format' });
  } finally {
    plain.fill(0);
  }
}

/** Für JSON-Dateien: { iv, tag, ct } als Base64. */
function sealParts(key, plaintext, aad) {
  const b = seal(key, plaintext, { aad });
  return { iv: toB64(b.subarray(0, IV_LEN)), tag: toB64(b.subarray(IV_LEN, IV_LEN + TAG_LEN)), ct: toB64(b.subarray(IV_LEN + TAG_LEN)) };
}

/** Gegenstück zu sealParts (strenges Base64, feste Längen). */
function openParts(key, parts, aad, what = 'Schlüsselhülle') {
  if (!parts || typeof parts !== 'object') throw new VaultError('CORRUPT', `${what} fehlt`);
  const iv = fromB64(parts.iv, { len: IV_LEN, what: `${what} (IV)` });
  const tag = fromB64(parts.tag, { len: TAG_LEN, what: `${what} (Prüfwert)` });
  const ct = fromB64(parts.ct, { max: 1 << 20, what: `${what} (Inhalt)` });
  return open(key, Buffer.concat([iv, tag, ct]), { aad, what });
}

module.exports = { KEY_LEN, IV_LEN, TAG_LEN, seal, open, sealJson, openJson, sealParts, openParts, checkKey };
