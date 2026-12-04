'use strict';
/**
 * Passwort-geschützte Sicherung (Datei *.planwerk) – zum Umzug oder als
 * zusätzliche Sicherung, inklusive aller Bilder und Anhänge.
 *
 * Format 2 (gestreamt, beliebig gross):
 *   "PLWX" | 0x02 | salt(16) | logN(1) | Datensätze …
 *   Datensatz: Länge(4) | IV(12) | TAG(16) | AES-256-GCM(Inhalt)
 *     AAD = "planwerk:export2:<Nummer>"
 *   Datensatz 0: JSON { kind, version, workspace, hostCert, blobs: [id…] }
 *   Datensatz 1…n: je eine Datei: idLen(1) | id | mimeLen(1) | mime | Inhalt
 *   Letzter Datensatz: "ENDE" (erkennt abgeschnittene Dateien)
 * Format 1 (Planwerk 1.0) wird weiterhin gelesen – über den gemeinsamen Tresor-Kern
 * (planwerkExportOpen). Format 2 gibt es nur in Planwerk (gestreamt, für grosse Sicherungen).
 */
const fs = require('fs');
const crypto = require('crypto');
const { exportDecrypt } = require('./secure-file');

const MAGIC = Buffer.from('PLWX');
const LOG_N = 17;

function deriveKey(password, salt, logN) {
  return crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, { N: 2 ** logN, r: 8, p: 1, maxmem: 512 * 1024 * 1024 });
}

function sealRecord(key, index, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(`planwerk:export2:${index}`));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(ct.length);
  return Buffer.concat([len, iv, c.getAuthTag(), ct]);
}

/**
 * Schreibt die Sicherung. blobs: { list(): string[], get(id): {data, mime} }
 */
function writeExport(file, { workspace, hostCert }, blobs, password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('Das Passwort muss mindestens 8 Zeichen lang sein.');
  const salt = crypto.randomBytes(16);
  const key = deriveKey(password, salt, LOG_N);
  const ids = blobs.list();
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, Buffer.concat([MAGIC, Buffer.from([2]), salt, Buffer.from([LOG_N])]));
    const head = { kind: 'planwerk-backup', version: 2, exportedAt: Date.now(), workspace, hostCert, blobs: ids };
    fs.writeSync(fd, sealRecord(key, 0, Buffer.from(JSON.stringify(head), 'utf8')));
    let i = 1;
    for (const id of ids) {
      let b;
      try { b = blobs.get(id); } catch { continue; } // beschädigte Datei überspringen
      const idb = Buffer.from(id);
      const mb = Buffer.from(String(b.mime).slice(0, 120));
      fs.writeSync(fd, sealRecord(key, i++, Buffer.concat([Buffer.from([idb.length]), idb, Buffer.from([mb.length]), mb, b.data])));
    }
    fs.writeSync(fd, sealRecord(key, i, Buffer.from('ENDE')));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return { blobs: ids.length };
}

/**
 * Liest eine Sicherung. onBlob(id, data, mime) wird pro Datei aufgerufen.
 * @returns {Promise<object>} Kopf { workspace, hostCert, … }
 */
async function readExport(file, password, onBlob = () => {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const first = Buffer.alloc(22);
    fs.readSync(fd, first, 0, 22, 0);
    if (!first.subarray(0, 4).equals(MAGIC)) throw new Error('Datei ist keine Planwerk-Sicherung');
    if (first[4] === 1) {
      if (size > 512 * 1024 * 1024) throw new Error('Datei zu gross');
      const buf = Buffer.alloc(size);
      fs.readSync(fd, buf, 0, size, 0);
      return await exportDecrypt(buf, password);
    }
    if (first[4] !== 2) throw new Error('Unbekannte Sicherungsversion – bitte Planwerk aktualisieren.');
    const salt = first.subarray(5, 21);
    const logN = first[21];
    if (logN < 14 || logN > 20) throw new Error('Ungültige Sicherung');
    const key = deriveKey(password, salt, logN);
    let pos = 22;
    let index = 0;
    const next = () => {
      if (pos + 32 > size) throw new Error('Die Sicherung ist unvollständig.');
      const h = Buffer.alloc(32);
      fs.readSync(fd, h, 0, 32, pos);
      const len = h.readUInt32BE(0);
      if (len > 210 * 1024 * 1024 || pos + 32 + len > size) throw new Error('Die Sicherung ist beschädigt.');
      const ct = Buffer.alloc(len);
      fs.readSync(fd, ct, 0, len, pos + 32);
      pos += 32 + len;
      const d = crypto.createDecipheriv('aes-256-gcm', key, h.subarray(4, 16));
      d.setAAD(Buffer.from(`planwerk:export2:${index++}`));
      d.setAuthTag(h.subarray(16, 32));
      try { return Buffer.concat([d.update(ct), d.final()]); } catch {
        throw new Error(index === 1 ? 'Falsches Passwort oder beschädigte Datei.' : 'Die Sicherung ist beschädigt.');
      }
    };
    const head = JSON.parse(next().toString('utf8'));
    for (;;) {
      const rec = next();
      if (rec.length === 4 && rec.toString() === 'ENDE') break;
      const il = rec[0];
      const id = rec.subarray(1, 1 + il).toString();
      const ml = rec[1 + il];
      const mime = rec.subarray(2 + il, 2 + il + ml).toString();
      onBlob(id, rec.subarray(2 + il + ml), mime);
    }
    return head;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { writeExport, readExport };
