'use strict';
/**
 * Verschlüsselte Ablage für JSON-Daten.
 *
 * Format (Binär):  "PLWK" | 0x01 | IV(12) | TAG(16) | Ciphertext
 * Algorithmus:     AES-256-GCM, AAD = "planwerk:<name>"
 *
 * Verschlüsseln, Entschlüsseln und das atomare Schreiben kommen aus dem gemeinsamen
 * Tresor-Kern (vendor/sphere-core/electron/vault, «Formate von Planwerk») – byte-gleich
 * wie bis Planwerk 1.2, ältere Versionen lesen die Dateien weiter.
 *
 * Schreiben ist atomar und mit Gegenprobe: Temp-Datei → fsync → zurücklesen (Bytes gleich
 * und z. B. wieder entschlüsselbar) → umbenennen, mit Wiederholungen, falls ein
 * Virenscanner oder Sync-Programm die Datei kurz sperrt. Schlägt etwas fehl, bleibt die
 * bisherige Datei unverändert – ein Absturz hinterlässt höchstens eine Temp-Datei.
 *
 * Passwort-Sicherungen im alten Format 1 («PLWX» 0x01, Planwerk 1.0) liest ebenfalls der
 * Kern (exportDecrypt). Das heutige Sicherungsformat 2 steht in export.js.
 */
const fs = require('fs');
const path = require('path');
const V = require('../vendor/sphere-core/electron/vault/index.cjs');

function encryptJson(obj, key, aadName) {
  return V.sealPlanwerkJson(obj, key, aadName);
}

function decryptJson(buf, key, aadName) {
  return V.openPlanwerkJson(buf, key, aadName);
}

/**
 * Schreibt atomar mit Gegenprobe. verify(bytes) bekommt die zurückgelesenen Bytes und wirft,
 * wenn sie ungültig sind – dann bleibt die bisherige Datei unverändert.
 */
function writeAtomic(file, data, verify = null) {
  V.writeFileAtomicSync(file, data, verify ? { verify } : {});
}

/** Verschlüsseltes JSON atomar schreiben; danach muss es sich mit demselben Schlüssel wieder öffnen lassen. */
function writeJson(file, obj, key, aadName) {
  writeAtomic(file, encryptJson(obj, key, aadName), (b) => decryptJson(b, key, aadName));
}

/** Passwort-Sicherung im Format 1 (Planwerk 1.0) lesen – wirft bei falschem Passwort. */
function exportDecrypt(buf, password) {
  return V.planwerkExportOpen(buf, password);
}

/**
 * Persistenter, verschlüsselter JSON-Speicher mit verzögertem Schreiben
 * und täglichen Sicherungskopien.
 */
class SecureStore {
  constructor({ file, key, name, backupDir = null, keepBackups = 14 }) {
    this.file = file;
    this.key = key;
    this.name = name;
    this.backupDir = backupDir;
    this.keepBackups = keepBackups;
    this.timer = null;
    this.pending = null;
  }

  load(fallback) {
    if (!fs.existsSync(this.file)) return fallback();
    const buf = fs.readFileSync(this.file);
    return decryptJson(buf, this.key, this.name);
  }

  saveSoon(obj, delay = 400) {
    this.pending = obj;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try { this.flush(); } catch (e) { console.error(`Speichern (${this.name}):`, e.message); }
    }, delay);
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.pending) return;
    const obj = this.pending;
    this.pending = null;
    try {
      writeJson(this.file, obj, this.key, this.name);
    } catch (e) {
      if (!this.pending) this.pending = obj; // beim nächsten Speichern nochmals versuchen
      throw e;
    }
    this.backupDaily();
  }

  saveNow(obj) {
    this.pending = obj;
    this.flush();
  }

  backupDaily() {
    if (!this.backupDir) return;
    try {
      const day = new Date().toISOString().slice(0, 10);
      const target = path.join(this.backupDir, `${this.name}-${day}.sbx`);
      if (fs.existsSync(target)) return;
      fs.mkdirSync(this.backupDir, { recursive: true });
      fs.copyFileSync(this.file, target);
      const old = fs.readdirSync(this.backupDir)
        .filter((f) => f.startsWith(this.name + '-') && f.endsWith('.sbx'))
        .sort();
      while (old.length > this.keepBackups) {
        fs.rmSync(path.join(this.backupDir, old.shift()), { force: true });
      }
    } catch {
      /* Sicherungskopie ist best effort */
    }
  }
}

module.exports = { encryptJson, decryptJson, writeAtomic, writeJson, exportDecrypt, SecureStore };
