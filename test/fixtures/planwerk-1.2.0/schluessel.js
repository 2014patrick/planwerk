'use strict';
// Schlüssel laden und speichern genau wie Planwerk 1.2.0 (electron/main.js, Zeilen 179–205 in v1.2.0, unverändert
// übernommen; nur safeStorage, Datenordner und hasData werden übergeben, statt aus main.js zu kommen).
// Dient den Tests «Zurück auf 1.2.0»: liest Planwerk 1.2.0 den Datenordner nach 1.3 weiter – und umgekehrt?
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./secure-file');

module.exports = function schluessel120({ DATA_DIR, safeStorage, hasData }) {
  const KEY_FILE = () => path.join(DATA_DIR, 'key.bin');
  const RAW_KEY_FILE = () => path.join(DATA_DIR, 'key.raw');

  // ---- ab hier wörtlich aus v1.2.0 electron/main.js ----
function loadKey() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE())) {
    let key;
    try {
      key = Buffer.from(safeStorage.decryptString(fs.readFileSync(KEY_FILE())), 'base64');
    } catch {
      throw Object.assign(new Error('Der Schlüssel dieses Datenordners gehört zu einem anderen Windows-Konto oder PC.'), { code: 'KEY' });
    }
    if (key.length !== 32) throw Object.assign(new Error('Schlüsseldatei ist beschädigt.'), { code: 'KEY' });
    return { key, protected: true };
  }
  if (fs.existsSync(RAW_KEY_FILE())) return { key: fs.readFileSync(RAW_KEY_FILE()), protected: false };
  if (hasData(DATA_DIR)) throw Object.assign(new Error('Der Schlüssel zu diesen Daten fehlt.'), { code: 'KEY' });
  const key = crypto.randomBytes(32);
  storeKey(key);
  return { key, protected: safeStorage.isEncryptionAvailable() };
}

function storeKey(key) {
  if (safeStorage.isEncryptionAvailable()) {
    writeAtomic(KEY_FILE(), safeStorage.encryptString(key.toString('base64')));
    fs.rmSync(RAW_KEY_FILE(), { force: true });
  } else {
    writeAtomic(RAW_KEY_FILE(), key);
  }
}
  // ---- Ende ----

  return { loadKey, storeKey };
};
