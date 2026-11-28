'use strict';
/**
 * Verschlüsselte Ablage für JSON-Daten.
 *
 * Format (Binär):  "PLWK" | 0x01 | IV(12) | TAG(16) | Ciphertext
 * Algorithmus:     AES-256-GCM, AAD = "planwerk:<name>"
 *
 * Schreiben ist atomar (tmp-Datei + fsync + rename), damit ein Absturz oder
 * Stromausfall nie eine halb geschriebene Datei hinterlässt.
 *
 * Für Passwort-Sicherungen (Export) gibt es zusätzlich ein Format mit scrypt:
 *  "PLWX" | 0x01 | salt(16) | N-log2(1) | IV(12) | TAG(16) | Ciphertext
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('PLWK');
const MAGIC_EXPORT = Buffer.from('PLWX');
const VERSION = 1;

function encryptJson(obj, key, aadName) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Ungültiger Schlüssel');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('planwerk:' + aadName));
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), iv, tag, ct]);
}

function decryptJson(buf, key, aadName) {
  if (buf.length < 4 + 1 + 12 + 16 || !buf.subarray(0, 4).equals(MAGIC)) {
    throw new Error('Datei ist keine Planwerk-Datei');
  }
  if (buf[4] !== VERSION) throw new Error('Unbekannte Dateiversion');
  const iv = buf.subarray(5, 17);
  const tag = buf.subarray(17, 33);
  const ct = buf.subarray(33);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('planwerk:' + aadName));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

// --- Passwortgeschützter Export (für Umzug auf anderen PC) -----------------
const SCRYPT_LOG_N = 17; // N = 131072
function deriveExportKey(password, salt, logN) {
  return crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, {
    N: 2 ** logN, r: 8, p: 1, maxmem: 512 * 1024 * 1024,
  });
}

function exportEncrypt(obj, password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Das Passwort muss mindestens 8 Zeichen lang sein.');
  }
  const salt = crypto.randomBytes(16);
  const key = deriveExportKey(password, salt, SCRYPT_LOG_N);
  const inner = encryptJson(obj, key, 'export');
  return Buffer.concat([MAGIC_EXPORT, Buffer.from([VERSION]), salt, Buffer.from([SCRYPT_LOG_N]), inner.subarray(5)]);
}

function exportDecrypt(buf, password) {
  if (buf.length < 4 + 1 + 16 + 1 + 12 + 16 || !buf.subarray(0, 4).equals(MAGIC_EXPORT)) {
    throw new Error('Datei ist keine Planwerk-Sicherung');
  }
  const salt = buf.subarray(5, 21);
  const logN = buf[21];
  if (logN < 14 || logN > 20) throw new Error('Ungültige Sicherung');
  const key = deriveExportKey(password, salt, logN);
  const inner = Buffer.concat([MAGIC, Buffer.from([VERSION]), buf.subarray(22)]);
  try {
    return decryptJson(inner, key, 'export');
  } catch {
    throw new Error('Falsches Passwort oder beschädigte Datei.');
  }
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
    this.timer = setTimeout(() => this.flush(), delay);
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.pending) return;
    const obj = this.pending;
    this.pending = null;
    writeAtomic(this.file, encryptJson(obj, this.key, this.name));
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

module.exports = { encryptJson, decryptJson, writeAtomic, exportEncrypt, exportDecrypt, SecureStore };
