'use strict';
/**
 * Datenschlüssel und Wiederherstellungsschlüssel.
 *
 * Der Datenschlüssel (256 Bit, zufällig) verschlüsselt alle Dateien. Er liegt
 * zweimal eingepackt im Datenordner:
 *   key.bin            – durch Windows (DPAPI) an das Benutzerkonto gebunden
 *   key-recovery.json  – mit dem Wiederherstellungsschlüssel (160 Bit, scrypt)
 * Geht Windows verloren, öffnet der Wiederherstellungsschlüssel die Daten und
 * alle automatischen Sicherungen auf jedem PC wieder.
 */
const crypto = require('crypto');

// Crockford-Base32 ohne I, L, O, U – gut lesbar und abtippbar.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_BYTES = 20; // 160 Bit → 32 Zeichen → 8 Gruppen à 4
const KDF = { logN: 16, r: 8, p: 1 };

function base32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function unbase32(str) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of str) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('ungültiges Zeichen');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

const groups = (s) => s.match(/.{1,4}/g);

/** Neuer Wiederherstellungsschlüssel, z. B. «7K3M-Q9XA-…» (8 Gruppen). */
function newRecoveryCode() {
  const bytes = crypto.randomBytes(CODE_BYTES);
  return { bytes, code: groups(base32(bytes)).join('-') };
}

/** Eingabe tolerant lesen: Leerzeichen/Bindestriche egal, O→0, I/L→1. */
function normalizeCode(input) {
  const s = String(input || '').toUpperCase().replace(/[\s\-_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 32 || /[^0-9A-Z]/.test(s) || s.includes('U')) throw new Error('Der Wiederherstellungsschlüssel hat 32 Zeichen (8 Gruppen à 4).');
  const bytes = unbase32(s);
  if (bytes.length !== CODE_BYTES) throw new Error('Wiederherstellungsschlüssel ungültig');
  return bytes;
}

/** Gruppe n (0–7) eines Codes in normalisierter Form – für die Kontrollabfrage. */
function codeGroup(code, n) {
  const s = String(code).replace(/-/g, '');
  return s.slice(n * 4, n * 4 + 4);
}
function normalizeGroup(input) {
  return String(input || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

function deriveKek(codeBytes, salt, kdf = KDF) {
  return crypto.scryptSync(codeBytes, salt, 32, { N: 2 ** kdf.logN, r: kdf.r, p: kdf.p, maxmem: 256 * 1024 * 1024 });
}

const AAD = Buffer.from('planwerk:recovery-v1');

/** Packt den Datenschlüssel mit dem Wiederherstellungsschlüssel ein. */
function wrapKey(dataKey, codeBytes) {
  const salt = crypto.randomBytes(16);
  const kek = deriveKek(codeBytes, salt);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', kek, iv);
  c.setAAD(AAD);
  const wrapped = Buffer.concat([c.update(dataKey), c.final()]);
  return {
    v: 1,
    kdf: 'scrypt', ...KDF,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    wrapped: wrapped.toString('base64'),
    keyId: keyId(dataKey),
    createdAt: Date.now(),
  };
}

/** Öffnet den Datenschlüssel – wirft bei falschem Code. */
function unwrapKey(wrap, codeInput) {
  if (!wrap || wrap.v !== 1 || wrap.kdf !== 'scrypt') throw new Error('Unbekanntes Schlüsselformat');
  if (!(wrap.logN >= 14 && wrap.logN <= 20) || wrap.r !== 8 || wrap.p !== 1) throw new Error('Unbekanntes Schlüsselformat');
  const codeBytes = Buffer.isBuffer(codeInput) ? codeInput : normalizeCode(codeInput);
  const kek = deriveKek(codeBytes, Buffer.from(wrap.salt, 'base64'), wrap);
  const d = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(wrap.iv, 'base64'));
  d.setAAD(AAD);
  d.setAuthTag(Buffer.from(wrap.tag, 'base64'));
  try {
    const key = Buffer.concat([d.update(Buffer.from(wrap.wrapped, 'base64')), d.final()]);
    if (key.length !== 32) throw new Error('x');
    return key;
  } catch {
    throw new Error('Der Wiederherstellungsschlüssel passt nicht zu diesen Daten.');
  }
}

/** Kurze, nicht geheime Kennung eines Datenschlüssels (zum Zuordnen von Sicherungen). */
function keyId(dataKey) {
  return crypto.createHmac('sha256', dataKey).update('planwerk-key-id').digest('base64url').slice(0, 12);
}

module.exports = { newRecoveryCode, normalizeCode, codeGroup, normalizeGroup, wrapKey, unwrapKey, keyId };
