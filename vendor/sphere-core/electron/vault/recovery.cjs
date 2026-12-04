'use strict';
// Wiederherstellungsschlüssel: öffnet die Daten, wenn das Passwort vergessen wurde oder der Windows-Schutz
// (DPAPI) nicht mehr passt (neuer PC, neues Windows-Konto). Zwei Formate sind im Einsatz:
//
//   'zenit'     30 Zeichen in 6 Gruppen à 5, z. B. «K7QXM-…»; Alphabet ohne 0/O und 1/I/L (31 Zeichen,
//               ≈ 148 Bit Zufall). Geheimnis für scrypt = die 30 Zeichen als Text.
//   'planwerk'  20 Zufallsbytes als Crockford-Base32: 32 Zeichen in 8 Gruppen à 4 (160 Bit). Eingabe tolerant
//               (O → 0, I/L → 1). Geheimnis für scrypt = die 20 Bytes.
//
// Beide Formate bleiben lesbar. Für neue Apps gilt 'zenit' als Standard.

const crypto = require('node:crypto');

const ZENIT = Object.freeze({ id: 'zenit', alphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', length: 30, group: 5, secret: 'text' });
const PLANWERK = Object.freeze({ id: 'planwerk', alphabet: '0123456789ABCDEFGHJKMNPQRSTVWXYZ', length: 32, group: 4, bytes: 20, secret: 'bytes' });
const RECOVERY_SCHEMES = Object.freeze({ zenit: ZENIT, planwerk: PLANWERK });
const DEFAULT_SCHEME = 'zenit';

/** Hinweis bei falsch aufgebauter Eingabe (für die Anzeige). */
const RECOVERY_FORMAT_HINT = Object.freeze({
  zenit: 'Der Wiederherstellungsschlüssel hat 30 Zeichen: Buchstaben A–Z ohne I, L, O und Ziffern 2–9.',
  planwerk: 'Der Wiederherstellungsschlüssel hat 32 Zeichen (8 Gruppen à 4).',
});

// Leerzeichen, Bindestriche (auch typografische aus Word/PDF), Unterstriche und Punkte sind egal.
const STRIP = /[\s\-‐-―_.]/g;

function scheme(s = DEFAULT_SCHEME) {
  const sc = typeof s === 'string' ? RECOVERY_SCHEMES[s] : s && RECOVERY_SCHEMES[s.id] === s ? s : null;
  if (!sc) throw new TypeError(`Unbekanntes Format des Wiederherstellungsschlüssels: ${s && s.id ? s.id : s}`);
  return sc;
}

function base32(buf, alphabet) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

function unbase32(str, alphabet) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of str) {
    const i = alphabet.indexOf(ch);
    if (i < 0) return null;
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

const grouped = (plain, size) => plain.match(new RegExp(`.{1,${size}}`, 'g')).join('-');

/** Neuer, zufälliger Wiederherstellungsschlüssel (mit Bindestrichen gruppiert). */
function generateRecoveryCode(s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  let plain = '';
  if (sc.secret === 'text') {
    for (let i = 0; i < sc.length; i++) plain += sc.alphabet[crypto.randomInt(sc.alphabet.length)];
  } else {
    plain = base32(crypto.randomBytes(sc.bytes), sc.alphabet);
  }
  return grouped(plain, sc.group);
}

function cleanInput(input, sc) {
  let t = String(input ?? '')
    .toUpperCase()
    .replace(STRIP, '');
  if (sc.id === 'planwerk') t = t.replace(/O/g, '0').replace(/[IL]/g, '1');
  return t;
}

/** Bereinigte Form ohne Trennzeichen (Gross-/Kleinschreibung egal). null = ungültig. */
function normalizeRecoveryCode(input, s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  const t = cleanInput(input, sc);
  if (t.length !== sc.length) return null;
  for (const ch of t) if (!sc.alphabet.includes(ch)) return null;
  return t;
}

/**
 * Geheimnis für die Schlüsselableitung: Text (zenit) bzw. 20 Bytes (planwerk). null = ungültige Eingabe.
 * @returns {string|Buffer|null}
 */
function recoverySecret(input, s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  const norm = normalizeRecoveryCode(input, sc);
  if (!norm) return null;
  if (sc.secret === 'text') return norm;
  const bytes = unbase32(norm, sc.alphabet);
  return bytes && bytes.length === sc.bytes ? bytes : null;
}

/** Schreibweise mit Bindestrichen aus einer beliebigen gültigen Eingabe. null = ungültig. */
function formatRecoveryCode(input, s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  const norm = normalizeRecoveryCode(input, sc);
  return norm ? grouped(norm, sc.group) : null;
}

/** Gruppe Nummer index (ab 0) eines Schlüssels, bereinigt – für die Kontrollabfrage nach dem Notieren. */
function recoveryGroup(code, index, s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  const norm = normalizeRecoveryCode(code, sc);
  if (!norm || !Number.isInteger(index) || index < 0 || index >= sc.length / sc.group) return null;
  return norm.slice(index * sc.group, (index + 1) * sc.group);
}

/**
 * Kontrollabfrage: stimmen die eingegebenen Gruppen? answers = [{ pos: 0…, value: 'AB12' }, …]
 * Leere Liste = false.
 */
function checkRecoveryGroups(code, answers, s = DEFAULT_SCHEME) {
  const sc = scheme(s);
  if (!Array.isArray(answers) || !answers.length) return false;
  for (const a of answers) {
    const want = recoveryGroup(code, a && a.pos, sc);
    const got = cleanInput(a && a.value, sc);
    if (!want || got !== want) return false;
  }
  return true;
}

module.exports = {
  RECOVERY_SCHEMES,
  DEFAULT_SCHEME,
  RECOVERY_FORMAT_HINT,
  generateRecoveryCode,
  normalizeRecoveryCode,
  recoverySecret,
  formatRecoveryCode,
  recoveryGroup,
  checkRecoveryGroups,
};
