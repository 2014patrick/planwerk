'use strict';
// Geräte-Schutz: Datenschlüssel an dieses Windows-Benutzerkonto binden (Electron safeStorage).
//
// Wichtig zu wissen (Windows): safeStorage verschlüsselt mit einem AES-Schlüssel, der in der Datei
// «Local State» im userData-Ordner der App liegt und dort mit DPAPI an das Windows-Konto gebunden ist.
// Folgen:
//   - Fehlt «Local State» (gelöscht, Datenordner ohne sie kopiert) oder ist es ein anderer PC bzw. ein anderes
//     Windows-Konto, lässt sich die Hülle nicht mehr öffnen.
//   - Jede App hat ihr eigenes «Local State»: Apps können Hüllen anderer Apps nicht öffnen.
//   - Andere Programme desselben Windows-Kontos sind KEINE Grenze (DPAPI schützt nur gegen andere Konten und
//     gegen Diebstahl der Platte ohne Windows-Passwort).
// Darum darf die Geräte-Hülle nie der einzige Weg zu den Daten sein (Passwort oder Wiederherstellungsschlüssel).
//
// Schnittstelle (wie die «device»-Objekte in Zenit): available() synchron, encrypt(text) → Buffer,
// decrypt(buffer) → { result, shouldReEncrypt }.
//
// api: 'async' (encryptStringAsync … – Zenit, Mail), 'sync' (encryptString … – Planwerk bis 1.1) oder 'auto'.
// Wer heute 'sync' schreibt, bleibt dabei, solange ältere Versionen die Datei noch lesen müssen: laut Electron
// öffnet die asynchrone Schnittstelle synchron verschlüsselte Daten, umgekehrt ist es nicht zugesichert.

const { VaultError } = require('./errors.cjs');
const { fromB64, equalBytes, wipe } = require('./bytes.cjs');

/**
 * @param {object|null} safeStorage Electron safeStorage (erst nach app.whenReady() aufrufen)
 * @param {{ api?: 'auto'|'async'|'sync', platform?: string }} [o]
 */
async function createDeviceProtection(safeStorage, o = {}) {
  const platform = o.platform || process.platform;
  const want = o.api || 'auto';
  if (!['auto', 'async', 'sync'].includes(want)) throw new TypeError(`Unbekannte api: ${want}`);
  const s = safeStorage || {};
  const hasAsync = ['isAsyncEncryptionAvailable', 'encryptStringAsync', 'decryptStringAsync'].every((f) => typeof s[f] === 'function');
  const hasSync = ['isEncryptionAvailable', 'encryptString', 'decryptString'].every((f) => typeof s[f] === 'function');
  let kind = want === 'auto' ? (hasAsync ? 'async' : hasSync ? 'sync' : 'none') : want;
  if ((kind === 'async' && !hasAsync) || (kind === 'sync' && !hasSync)) kind = 'none';
  let ok = false;
  try {
    if (kind === 'async') ok = (await s.isAsyncEncryptionAvailable()) === true;
    else if (kind === 'sync') ok = s.isEncryptionAvailable() === true;
    if (ok && platform === 'linux') {
      // «basic_text» = fester, öffentlich bekannter Schlüssel – das ist kein Schutz
      const b = typeof s.getSelectedStorageBackend === 'function' ? s.getSelectedStorageBackend() : null;
      ok = !!b && b !== 'basic_text' && b !== 'unknown';
    }
  } catch {
    ok = false;
  }
  if (!ok) kind = 'none';
  const unavailable = () => new VaultError('NO_DEVICE', 'Windows-Schutz (DPAPI) ist nicht verfügbar');
  return Object.freeze({
    kind,
    available: () => ok,
    async encrypt(text) {
      if (!ok) throw unavailable();
      if (typeof text !== 'string') throw new TypeError('encrypt erwartet Text');
      const out = kind === 'async' ? await s.encryptStringAsync(text) : s.encryptString(text);
      return Buffer.from(out);
    },
    async decrypt(buf) {
      if (!ok) throw unavailable();
      const input = Buffer.from(buf);
      if (kind === 'sync') return { result: String(s.decryptString(input)), shouldReEncrypt: false };
      const r = await s.decryptStringAsync(input);
      return typeof r === 'string' ? { result: r, shouldReEncrypt: false } : { result: String(r && r.result), shouldReEncrypt: !!(r && r.shouldReEncrypt) };
    },
  });
}

const resultText = (out) => (typeof out === 'string' ? out : out && typeof out.result === 'string' ? out.result : null);

/** Ist die Geräte-Hülle nutzbar? (Objekt mit available(): boolean oder Promise<boolean>) */
async function deviceUsable(device) {
  try {
    return !!device && (await device.available()) === true;
  } catch {
    return false;
  }
}

/**
 * Datenschlüssel einpacken (Inhalt: Base64 des Schlüssels – so machen es alle drei Apps) und sofort prüfen.
 * @returns {Promise<Buffer>}
 */
async function protectKey(device, key) {
  if (!(await deviceUsable(device))) throw new VaultError('NO_DEVICE', 'Windows-Schutz (DPAPI) ist nicht verfügbar');
  const blob = Buffer.from(await device.encrypt(key.toString('base64')));
  const { key: back } = await unprotectKey(device, blob);
  const ok = equalBytes(back, key);
  wipe(back);
  if (!ok) throw new VaultError('VERIFY_FAILED', 'Windows-Schutz: Gegenprobe fehlgeschlagen');
  return blob;
}

/**
 * Datenschlüssel aus der Geräte-Hülle holen.
 * @returns {Promise<{ key: Buffer, shouldReEncrypt: boolean }>}
 */
async function unprotectKey(device, blob) {
  let text;
  let again = false;
  try {
    const out = await device.decrypt(Buffer.from(blob));
    text = resultText(out);
    again = !!(out && typeof out === 'object' && out.shouldReEncrypt);
  } catch (e) {
    throw new VaultError('DEVICE_KEY_INVALID', 'Geräteschlüssel passt nicht zu diesem PC', { cause: e });
  }
  let key;
  try {
    key = fromB64(text, { len: 32, what: 'Geräteschlüssel' });
  } catch (e) {
    throw new VaultError('DEVICE_KEY_INVALID', 'Geräteschlüssel passt nicht zu diesem PC', { cause: e });
  }
  return { key, shouldReEncrypt: again };
}

module.exports = { createDeviceProtection, deviceUsable, protectKey, unprotectKey };
