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
 *
 * Ver- und Entschlüsseln kommen aus dem gemeinsamen Tresor-Kern (Format «PLWB», byte-gleich
 * wie bis Planwerk 1.2). Jede neue Datei wird nach dem Schreiben zurückgelesen und geprüft.
 */
const fs = require('fs');
const path = require('path');
const V = require('../vendor/sphere-core/electron/vault/index.cjs');
const { writeAtomic } = require('./secure-file');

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
    this.salt = salt || null;
  }

  static validId(id) { return typeof id === 'string' && ID_RE.test(id); }

  idFor(buf) {
    if (!this.salt) throw new Error('Keine ID-Berechnung für Zwischenspeicher');
    return V.planwerkBlobId(this.salt, buf);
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
    const sealed = V.planwerkBlobSeal(buf, safeMime(mime), this.key, blobId);
    writeAtomic(target, sealed, (b) => {
      const back = V.planwerkBlobOpen(b, this.key, blobId);
      if (!back.data.equals(buf)) throw new Error('Inhalt weicht ab');
    });
    return blobId;
  }

  /** Liest und entschlüsselt – prüft zusätzlich, dass der Inhalt zur ID passt. */
  get(id) {
    const raw = fs.readFileSync(this.file(id));
    let out;
    try {
      out = V.planwerkBlobOpen(raw, this.key, id);
    } catch (e) {
      throw new Error(e && e.reason === 'auth' ? 'Datei ist beschädigt oder gehört nicht zu diesen Daten' : 'Datei ist beschädigt');
    }
    if (this.salt && this.idFor(out.data) !== id) throw new Error('Datei ist beschädigt');
    return { data: out.data, mime: out.mime };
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

/**
 * MIME-Typ für den Dateikopf: höchstens 120 Zeichen und 255 Bytes (das Längenfeld hat ein Byte),
 * sonst «application/octet-stream». Planwerk prüft MIME-Typen schon vorher (nur ASCII).
 */
function safeMime(mime) {
  const m = String(mime || 'application/octet-stream').slice(0, 120);
  return Buffer.byteLength(m, 'utf8') <= 255 ? m : 'application/octet-stream';
}

module.exports = { BlobStore, MAX_BLOB };
