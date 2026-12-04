'use strict';
/**
 * Datenschlüssel eines Planwerk-Datenordners – über den gemeinsamen Tresor-Kern
 * (vendor/sphere-core/electron/vault, «Formate von Planwerk»), Dateien wie bis Planwerk 1.2:
 *   key.bin   Datenschlüssel mit dem Windows-Schutz (Electron safeStorage, DPAPI), Inhalt Base64
 *   key.raw   nur wenn der Windows-Schutz fehlt (ungeschützt, wie bisher)
 * Der Windows-Schutz läuft über die SYNCHRONE Schnittstelle von safeStorage – wie Planwerk bis 1.2. So liest
 * auch eine ältere Version key.bin nach einem Zurückgehen weiter (die asynchrone Schnittstelle öffnet synchron
 * Verschlüsseltes, umgekehrt ist es nicht zugesichert).
 * Neu: key.bin wird nach dem Schreiben gleich wieder entschlüsselt und verglichen – erst dann ersetzt er die
 * bisherige Datei (atomar). Der Wiederherstellungsschlüssel (key-recovery.json) bleibt der zweite Weg zu den Daten.
 */
const fs = require('fs');
const V = require('../vendor/sphere-core/electron/vault/index.cjs');

function keyError(message) {
  return Object.assign(new Error(message), { code: 'KEY' });
}

/**
 * @param {object} o
 * @param {string} o.dir                Datenordner
 * @param {object} o.safeStorage        Electron safeStorage (erst nach app.whenReady benutzen)
 * @param {(dir: string) => boolean} o.hasData  liegen im Ordner schon Daten?
 * @param {string} [o.platform]         nur für Tests
 */
function createKeyStore({ dir, safeStorage, hasData, platform = process.platform }) {
  let device = null;

  /** Windows-Schutz aus dem Kern (einmal pro Start ermittelt). */
  async function deviceProtection() {
    if (!device) device = await V.createDeviceProtection(safeStorage, { api: 'sync', platform });
    return device;
  }

  /**
   * Schlüssel laden – oder beim allerersten Start erzeugen. Wirft { code: 'KEY' }, wenn key.bin zu einem anderen
   * Windows-Konto/PC gehört, beschädigt ist oder der Schlüssel zu vorhandenen Daten fehlt (→ Wiederherstellung).
   * @returns {Promise<{ key: Buffer, protected: boolean }>}
   */
  async function loadKey() {
    fs.mkdirSync(dir, { recursive: true });
    const dev = await deviceProtection();
    let r;
    try {
      r = await V.readPlanwerkKey(dir, dev);
    } catch (e) {
      throw keyError(e && e.code === 'CORRUPT' ? 'Schlüsseldatei ist beschädigt.' : 'Der Schlüssel dieses Datenordners gehört zu einem anderen Windows-Konto oder PC.');
    }
    if (r) return r;
    if (hasData(dir)) throw keyError('Der Schlüssel zu diesen Daten fehlt.');
    const key = V.newDataKey();
    const w = await V.writePlanwerkKey(dir, key, dev);
    return { key, protected: w.protected };
  }

  /** Schlüssel (neu) an dieses Windows-Konto binden – z. B. nach der Wiederherstellung. Mit Gegenprobe. */
  async function storeKey(key) {
    return V.writePlanwerkKey(dir, key, await deviceProtection());
  }

  return { deviceProtection, loadKey, storeKey };
}

module.exports = { createKeyStore };
