'use strict';
/**
 * Verschlüsselte Dateiablage für Bilder und Anhänge.
 *
 * Jede Datei liegt einzeln unter blobs/<xx>/<id>.blob:
 *   "PLWB" | 0x01 | IV(12) | TAG(16) | AES-256-GCM( mimeLen(1) | mime | Inhalt )
 *   AAD = "planwerk:blob:<id>"
 *
 * Die ID ist ein HMAC über den Inhalt mit einem geheimen Wert des
 * Arbeitsbereichs: gleiche Dateien werden nur einmal gespeichert, und ohne den
 * Schlüssel verrät der Dateiname nichts über den Inhalt.
 * Dateien sind unveränderlich – Änderungen erzeugen eine neue ID.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./secure-file');

const MAGIC = Buffer.from('PLWB');
const ID_RE = /^[A-Za-z0-9_-]{20,64}$/;
const MAX_BLOB = 100 * 1024 * 1024;

class BlobStore {
  /**
   * @param {object} o
   * @param {string} o.dir        Ordner «blobs»
   * @param {Buffer} o.key        Datenschlüssel (256 Bit)
   * @param {string} [o.salt]     Geheimer Wert für IDs (Base64); ohne → fremde IDs (Zwischenspeicher)
   */
  constructor({ dir, key, salt = null }) {
    this.dir = dir;
    this.key = key;
    this.salt = salt ? Buffer.from(salt, 'base64') : null;
  }

  static validId(id) { return typeof id === 'string' && ID_RE.test(id); }

  idFor(buf) {
    if (!this.salt) throw new Error('Keine ID-Berechnung für Zwischenspeicher');
    return crypto.createHmac('sha256', this.salt).update(buf).digest('base64url').slice(0, 32);
  }

  file(id) {
    if (!BlobStore.validId(id)) throw new Error('Datei-ID ungültig');
    return path.join(this.dir, id.slice(0, 2).toLowerCase(), `${id}.blob`);
  }

  has(id) {
    try { return fs.statSync(this.file(id)).isFile(); } catch { return false; }
  }

  /** Speichert Inhalt, gibt die ID zurück. id nur für Zwischenspeicher (fremde ID). */
  put(buf, mime = 'application/octet-stream', id = null) {
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    if (buf.length > MAX_BLOB) throw new Error('Datei zu gross (max. 100 MB)');
    const blobId = id || this.idFor(buf);
    const target = this.file(blobId);
    if (fs.existsSync(target)) return blobId;
    const m = Buffer.from(String(mime || 'application/octet-stream').slice(0, 120), 'utf8');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from('planwerk:blob:' + blobId));
    const ct = Buffer.concat([c.update(Buffer.from([m.length])), c.update(m), c.update(buf), c.final()]);
    writeAtomic(target, Buffer.concat([MAGIC, Buffer.from([1]), iv, c.getAuthTag(), ct]));
    return blobId;
  }

  /** Liest und entschlüsselt – prüft zusätzlich, dass der Inhalt zur ID passt. */
  get(id) {
    const raw = fs.readFileSync(this.file(id));
    if (raw.length < 33 || !raw.subarray(0, 4).equals(MAGIC) || raw[4] !== 1) throw new Error('Datei ist beschädigt');
    const d = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(5, 17));
    d.setAAD(Buffer.from('planwerk:blob:' + id));
    d.setAuthTag(raw.subarray(17, 33));
    let plain;
    try { plain = Buffer.concat([d.update(raw.subarray(33)), d.final()]); } catch { throw new Error('Datei ist beschädigt oder gehört nicht zu diesen Daten'); }
    const ml = plain[0];
    const mime = plain.subarray(1, 1 + ml).toString('utf8');
    const data = plain.subarray(1 + ml);
    if (this.salt && this.idFor(data) !== id) throw new Error('Datei ist beschädigt');
    return { data, mime };
  }

  size(id) {
    try { return fs.statSync(this.file(id)).size; } catch { return 0; }
  }

  delete(id) {
    try { fs.rmSync(this.file(id), { force: true }); } catch { /* egal */ }
  }

  list() {
    const out = [];
    let dirs = [];
    try { dirs = fs.readdirSync(this.dir); } catch { return out; }
    for (const d of dirs) {
      let files = [];
      try { files = fs.readdirSync(path.join(this.dir, d)); } catch { continue; }
      for (const f of files) if (f.endsWith('.blob') && ID_RE.test(f.slice(0, -5))) out.push(f.slice(0, -5));
    }
    return out;
  }

  totalBytes() {
    let n = 0;
    for (const id of this.list()) n += this.size(id);
    return n;
  }
}

module.exports = { BlobStore, MAX_BLOB };
