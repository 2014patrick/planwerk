'use strict';
// Datenschlüssel einpacken: Ein zufälliger 256-Bit-Datenschlüssel verschlüsselt alle Daten. Er liegt nie im
// Klartext auf der Platte, sondern «eingepackt» – mit einem aus Passwort bzw. Wiederherstellungsschlüssel
// abgeleiteten Hüllschlüssel (scrypt → AES-256-GCM). Passwort ändern = nur neu einpacken, Daten bleiben.
//
// Standard-Aufbau einer Hülle (wie Zenit «tresor.json»):
//   { kdf: { name: 'scrypt', N, r, p, keyLen: 32, salt: <Base64> }, wrapped: { iv, tag, ct } }
// Andere Aufbauten (Mail, Planwerk) wandeln die Format-Module in diesen um.

const crypto = require('node:crypto');
const { VaultError } = require('./errors.cjs');
const { SCRYPT_DEFAULT, checkScrypt, isValidScrypt, deriveKey } = require('./kdf.cjs');
const { sealParts, openParts, KEY_LEN, checkKey } = require('./aead.cjs');
const { fromB64, toB64, equalBytes, wipe } = require('./bytes.cjs');

/** Neuer, zufälliger Datenschlüssel (32 Byte). */
function newDataKey() {
  return crypto.randomBytes(KEY_LEN);
}

/** true, wenn block wie eine Hülle aufgebaut ist (Inhalte werden beim Öffnen streng geprüft). */
function isWrapBlock(block) {
  const w = block && block.wrapped;
  return (
    !!block &&
    typeof block === 'object' &&
    isValidScrypt(block.kdf) &&
    typeof block.kdf.salt === 'string' &&
    !!w &&
    typeof w.iv === 'string' &&
    typeof w.tag === 'string' &&
    typeof w.ct === 'string'
  );
}

/**
 * Packt den Datenschlüssel mit einem Geheimnis ein. Prüft das Ergebnis sofort (Öffnen mit demselben
 * Hüllschlüssel), bevor es zurückgegeben wird.
 * @param {Buffer} dataKey 32 Byte
 * @param {string|Buffer} secret Passwort (Text) oder Bytes
 * @param {{ aad: string, kdf?: object, saltLength?: number, normalize?: 'NFC'|'NFKC' }} o
 */
async function wrapKey(dataKey, secret, o) {
  checkKey(dataKey);
  if (!o || typeof o.aad !== 'string' || !o.aad) throw new TypeError('wrapKey: aad fehlt');
  const params = checkScrypt(o.kdf || SCRYPT_DEFAULT);
  const salt = crypto.randomBytes(o.saltLength || 32);
  const kek = await deriveKey(secret, salt, params, { normalize: o.normalize });
  try {
    const wrapped = sealParts(kek, dataKey, o.aad);
    const back = openParts(kek, wrapped, o.aad);
    const ok = equalBytes(back, dataKey);
    wipe(back);
    if (!ok) throw new VaultError('VERIFY_FAILED', 'Schlüsselhülle konnte nicht geprüft werden');
    return { kdf: { ...params, salt: toB64(salt) }, wrapped };
  } finally {
    wipe(kek);
  }
}

/**
 * Öffnet eine Hülle. Ergebnis: Datenschlüssel oder null, wenn das Geheimnis nicht passt.
 * Wirft VaultError('CORRUPT'), wenn die Hülle ungültig aufgebaut ist.
 * @param {object} block
 * @param {string|Buffer} secret
 * @param {{ aad: string, normalize?: 'NFC'|'NFKC' }} o
 * @returns {Promise<Buffer|null>}
 */
async function unwrapKey(block, secret, o) {
  if (!o || typeof o.aad !== 'string' || !o.aad) throw new TypeError('unwrapKey: aad fehlt');
  if (!isWrapBlock(block)) throw new VaultError('CORRUPT', 'Ungültige Schlüsselhülle', { reason: 'format' });
  const salt = fromB64(block.kdf.salt, { min: 16, max: 64, what: 'Salz' });
  const kek = await deriveKey(secret, salt, block.kdf, { normalize: o.normalize });
  try {
    const key = openParts(kek, block.wrapped, o.aad);
    if (key.length !== KEY_LEN) {
      wipe(key);
      throw new VaultError('CORRUPT', 'Schlüsselhülle enthält keinen gültigen Schlüssel', { reason: 'format' });
    }
    return key;
  } catch (e) {
    if (e && e.code === 'CORRUPT' && e.reason === 'auth') return null;
    throw e;
  } finally {
    wipe(kek);
  }
}

/** true, wenn die Hülle mit diesem Geheimnis genau diesen Datenschlüssel enthält. */
async function wrapMatches(block, secret, dataKey, o) {
  const k = await unwrapKey(block, secret, o);
  const ok = !!k && equalBytes(k, dataKey);
  wipe(k);
  return ok;
}

module.exports = { newDataKey, isWrapBlock, wrapKey, unwrapKey, wrapMatches, SCRYPT_DEFAULT };
