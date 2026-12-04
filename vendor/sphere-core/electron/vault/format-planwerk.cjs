'use strict';
// Formate von Planwerk (bis 1.1) – lesen und schreiben mit den Bausteinen des Kerns, Byte für Byte gleich aufgebaut.
//
//   key.bin            Datenschlüssel mit dem Windows-Schutz: safeStorage.encryptString(B64(schlüssel)) –
//                      Planwerk benutzt die SYNCHRONE Schnittstelle: createDeviceProtection(…, { api: 'sync' })
//   key.raw            Datenschlüssel ungeschützt (32 Byte), nur wenn der Windows-Schutz fehlt
//   key-recovery.json  { v: 1, kdf: 'scrypt', logN: 16, r: 8, p: 1, salt, iv, tag, wrapped, keyId, createdAt }
//                      Geheimnis = 20 Bytes des Wiederherstellungsschlüssels (Format 'planwerk'),
//                      AAD «planwerk:recovery-v1», keyId = HMAC(schlüssel, 'planwerk-key-id') → base64url[0..12]
//   *.sbx              «PLWK» 0x01 | IV | TAG | AES-GCM(JSON), AAD «planwerk:<name>» (core, p:<id>, n:<id>, journal, local)
//   *.planwerk         Export mit Passwort: «PLWX» 0x01 | Salz(16) | logN | IV | TAG | Geheimtext,
//                      scrypt(Passwort NFKC, N=2^logN, r=8, p=1), AAD «planwerk:export»
//   *.sbk              tägliche Sicherung: «PLWS» 0x01 | Kopf-Länge (4, BE) | Kopf (JSON) | IV | TAG | Geheimtext,
//                      AAD = «planwerk:bundle:» + SHA-256(Kopf); der Kopf enthält die Wiederherstellungs-Hülle
//   blobs/xx/<id>.blob «PLWB» 0x01 | IV | TAG | AES-GCM(mimeLänge(1) | mime | Inhalt), AAD «planwerk:blob:<id>»

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('./fs.cjs');
const { VaultError } = require('./errors.cjs');
const { deriveKey } = require('./kdf.cjs');
const { seal, open, sealJson, openJson, checkKey } = require('./aead.cjs');
const { fromB64, equalBytes, wipe } = require('./bytes.cjs');
const { writeFileAtomic } = require('./atomic.cjs');
const { wrapKey, unwrapKey } = require('./keywrap.cjs');
const { recoverySecret, RECOVERY_FORMAT_HINT } = require('./recovery.cjs');
const { deviceUsable } = require('./device.cjs');

const PLANWERK_FILES = Object.freeze({ key: 'key.bin', rawKey: 'key.raw', recovery: 'key-recovery.json' });
const PLWK = Buffer.from([0x50, 0x4c, 0x57, 0x4b, 0x01]); // «PLWK» + Version 1
const PLWX = Buffer.from([0x50, 0x4c, 0x57, 0x58, 0x01]); // «PLWX» + Version 1
const PLWS = Buffer.from([0x50, 0x4c, 0x57, 0x53, 0x01]); // «PLWS» + Version 1
const PLWB = Buffer.from([0x50, 0x4c, 0x57, 0x42, 0x01]); // «PLWB» + Version 1
const RECOVERY_AAD = 'planwerk:recovery-v1';
const RECOVERY_LOGN = 16;
const EXPORT_LOGN = 17;

const scryptOf = (logN, r = 8, p = 1) => ({ name: 'scrypt', N: 2 ** logN, r, p, keyLen: 32 });
const keyError = (cause) =>
  new VaultError('DEVICE_KEY_INVALID', 'Der Schlüssel dieses Datenordners gehört zu einem anderen Windows-Konto oder PC.', { cause });

// ------------------------------------------------------------------ Datenschlüssel (key.bin / key.raw)

/**
 * Liest den Datenschlüssel eines Planwerk-Datenordners.
 * @returns {Promise<{ key: Buffer, protected: boolean }|null>} null = keine Schlüsseldatei
 */
async function readPlanwerkKey(dir, device) {
  const bin = path.join(dir, PLANWERK_FILES.key);
  const raw = path.join(dir, PLANWERK_FILES.rawKey);
  if (fs.existsSync(bin)) {
    if (!(await deviceUsable(device))) throw keyError();
    let text;
    try {
      const out = await device.decrypt(fs.readFileSync(bin));
      text = typeof out === 'string' ? out : out && out.result;
    } catch (e) {
      throw keyError(e);
    }
    let key;
    try {
      key = fromB64(text, { len: 32, what: 'Schlüsseldatei' });
    } catch (e) {
      throw new VaultError('CORRUPT', 'Schlüsseldatei ist beschädigt.', { cause: e });
    }
    return { key, protected: true };
  }
  if (fs.existsSync(raw)) {
    const key = fs.readFileSync(raw);
    if (key.length !== 32) throw new VaultError('CORRUPT', 'Schlüsseldatei ist beschädigt.');
    return { key, protected: false };
  }
  return null;
}

/**
 * Speichert den Datenschlüssel wie Planwerk: mit Windows-Schutz als key.bin (key.raw wird entfernt),
 * sonst als key.raw. Mit Gegenprobe.
 * @returns {Promise<{ protected: boolean }>}
 */
async function writePlanwerkKey(dir, key, device) {
  checkKey(key);
  const bin = path.join(dir, PLANWERK_FILES.key);
  const raw = path.join(dir, PLANWERK_FILES.rawKey);
  if (await deviceUsable(device)) {
    const blob = Buffer.from(await device.encrypt(key.toString('base64')));
    await writeFileAtomic(bin, blob, {
      verify: async (b) => {
        const out = await device.decrypt(b);
        const got = fromB64(typeof out === 'string' ? out : out && out.result, { len: 32, what: 'Schlüsseldatei' });
        const ok = equalBytes(got, key);
        wipe(got);
        if (!ok) throw new Error('Schlüsseldatei passt nicht');
      },
    });
    fs.rmSync(raw, { force: true });
    return { protected: true };
  }
  await writeFileAtomic(raw, key, {
    verify: (b) => {
      if (!equalBytes(b, key)) throw new Error('Schlüsseldatei passt nicht');
    },
  });
  return { protected: false };
}

// ------------------------------------------------------------------ Wiederherstellung (key-recovery.json)

/** Kurze, nicht geheime Kennung eines Datenschlüssels (zum Zuordnen von Sicherungen). */
function planwerkKeyId(dataKey) {
  return crypto.createHmac('sha256', dataKey).update('planwerk-key-id').digest('base64url').slice(0, 12);
}

function recoveryBytes(code) {
  if (Buffer.isBuffer(code)) {
    if (code.length !== 20) throw new VaultError('BAD_RECOVERY', 'Wiederherstellungsschlüssel ungültig');
    return code;
  }
  const b = recoverySecret(code, 'planwerk');
  if (!b) throw new VaultError('BAD_RECOVERY', RECOVERY_FORMAT_HINT.planwerk);
  return b;
}

/**
 * Packt den Datenschlüssel mit dem Wiederherstellungsschlüssel ein (Aufbau wie keys.wrapKey in Planwerk).
 * @param {Buffer} dataKey
 * @param {string|Buffer} code Eingabe (Text) oder die 20 Bytes
 * @param {{ now?: () => number }} [o]
 */
async function planwerkWrapRecovery(dataKey, code, o = {}) {
  checkKey(dataKey);
  const bytes = recoveryBytes(code);
  const block = await wrapKey(dataKey, bytes, { aad: RECOVERY_AAD, kdf: scryptOf(RECOVERY_LOGN), saltLength: 16 });
  return {
    v: 1,
    kdf: 'scrypt',
    logN: RECOVERY_LOGN,
    r: 8,
    p: 1,
    salt: block.kdf.salt,
    iv: block.wrapped.iv,
    tag: block.wrapped.tag,
    wrapped: block.wrapped.ct,
    keyId: planwerkKeyId(dataKey),
    createdAt: (o.now || Date.now)(),
  };
}

/** Öffnet key-recovery.json bzw. die Hülle aus einer Sicherung – wirft bei falschem Schlüssel. */
async function planwerkUnwrapRecovery(wrap, code) {
  if (!wrap || wrap.v !== 1 || wrap.kdf !== 'scrypt' || !Number.isInteger(wrap.logN)) {
    throw new VaultError('CORRUPT', 'Unbekanntes Schlüsselformat', { reason: 'format' });
  }
  const block = {
    kdf: { ...scryptOf(wrap.logN, wrap.r, wrap.p), salt: wrap.salt },
    wrapped: { iv: wrap.iv, tag: wrap.tag, ct: wrap.wrapped },
  };
  const bytes = recoveryBytes(code);
  let key;
  try {
    key = await unwrapKey(block, bytes, { aad: RECOVERY_AAD });
  } catch (e) {
    if (e && e.code === 'CORRUPT') throw new VaultError('CORRUPT', 'Unbekanntes Schlüsselformat', { cause: e, reason: 'format' });
    throw e;
  }
  if (!key) throw new VaultError('WRONG_RECOVERY', 'Der Wiederherstellungsschlüssel passt nicht zu diesen Daten.');
  return key;
}

function readPlanwerkRecovery(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, PLANWERK_FILES.recovery), 'utf8'));
  } catch {
    return null;
  }
}

async function writePlanwerkRecovery(dir, wrap) {
  const text = JSON.stringify(wrap, null, 2);
  await writeFileAtomic(path.join(dir, PLANWERK_FILES.recovery), text, {
    verify: (b) => {
      const back = JSON.parse(b.toString('utf8'));
      if (back.keyId !== wrap.keyId || back.wrapped !== wrap.wrapped) throw new Error('Hülle weicht ab');
    },
  });
}

// ------------------------------------------------------------------ Dateien (*.sbx)

function sealPlanwerkJson(obj, key, name) {
  return sealJson(key, obj, { aad: 'planwerk:' + name, prefix: PLWK });
}

function openPlanwerkJson(buf, key, name) {
  return openJson(key, buf, { aad: 'planwerk:' + name, prefix: PLWK, what: 'Planwerk-Datei' });
}

// ------------------------------------------------------------------ Export mit Passwort (*.planwerk)

async function planwerkExportSeal(obj, password) {
  if (typeof password !== 'string' || password.length < 8) throw new VaultError('WEAK', 'Das Passwort muss mindestens 8 Zeichen lang sein.');
  const salt = crypto.randomBytes(16);
  const key = await deriveKey(password, salt, scryptOf(EXPORT_LOGN), { normalize: 'NFKC' });
  try {
    const inner = sealPlanwerkJson(obj, key, 'export');
    return Buffer.concat([PLWX, salt, Buffer.from([EXPORT_LOGN]), inner.subarray(PLWK.length)]);
  } finally {
    wipe(key);
  }
}

async function planwerkExportOpen(buf, password) {
  if (!Buffer.isBuffer(buf) || buf.length < PLWX.length + 16 + 1 + 12 + 16 || !buf.subarray(0, PLWX.length).equals(PLWX)) {
    throw new VaultError('CORRUPT', 'Datei ist keine Planwerk-Sicherung', { reason: 'format' });
  }
  const salt = buf.subarray(5, 21);
  const logN = buf[21];
  const key = await deriveKey(String(password ?? ''), Buffer.from(salt), scryptOf(logN), { normalize: 'NFKC' });
  try {
    return openPlanwerkJson(Buffer.concat([PLWK, buf.subarray(22)]), key, 'export');
  } catch (e) {
    throw new VaultError('WRONG_PASSWORD', 'Falsches Passwort oder beschädigte Datei.', { cause: e });
  } finally {
    wipe(key);
  }
}

// ------------------------------------------------------------------ tägliche Sicherung (*.sbk)

const bundleAad = (headerBytes) => Buffer.concat([Buffer.from('planwerk:bundle:'), crypto.createHash('sha256').update(headerBytes).digest()]);

function planwerkBundleWrite(data, { key, recovery = null, now = Date.now }) {
  const header = Buffer.from(
    JSON.stringify({
      v: 1,
      app: 'planwerk',
      createdAt: now(),
      recovery,
      counts: { projects: Object.keys(data.projects || {}).length, notes: Object.keys(data.notes || {}).length },
      name: data.name,
    }),
    'utf8',
  );
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length);
  return Buffer.concat([PLWS, len, header, seal(key, JSON.stringify(data), { aad: bundleAad(header) })]);
}

function planwerkBundleHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 9 || !buf.subarray(0, PLWS.length).equals(PLWS)) {
    throw new VaultError('CORRUPT', 'Datei ist keine Planwerk-Sicherung', { reason: 'format' });
  }
  const hl = buf.readUInt32BE(5);
  if (hl > 64 * 1024 || 9 + hl + 28 > buf.length) throw new VaultError('CORRUPT', 'Sicherung ist beschädigt', { reason: 'format' });
  const headerBytes = buf.subarray(9, 9 + hl);
  let header;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
  } catch (e) {
    throw new VaultError('CORRUPT', 'Sicherung ist beschädigt', { cause: e, reason: 'format' });
  }
  return { header, headerBytes, rest: buf.subarray(9 + hl) };
}

/**
 * Liest eine Sicherung – mit dem Datenschlüssel (key) oder über unlock(header) → Schlüssel
 * (z. B. h => planwerkUnwrapRecovery(h.recovery, code)).
 */
async function planwerkBundleRead(buf, { key = null, unlock = null } = {}) {
  const { header, headerBytes, rest } = planwerkBundleHeader(buf);
  const k = key || (unlock ? await unlock(header) : null);
  if (!k) throw new VaultError('LOCKED', 'Kein Schlüssel');
  let data;
  try {
    data = openJson(k, rest, { aad: bundleAad(headerBytes), what: 'Sicherung' });
  } catch (e) {
    throw new VaultError('CORRUPT', 'Die Sicherung passt nicht zu diesem Schlüssel oder ist beschädigt.', { cause: e });
  }
  return { header, data, key: k };
}

// ------------------------------------------------------------------ Anhänge (blobs)

function planwerkBlobId(saltB64, content) {
  return crypto.createHmac('sha256', Buffer.from(saltB64, 'base64')).update(content).digest('base64url').slice(0, 32);
}

function planwerkBlobSeal(content, mime, key, id) {
  const m = Buffer.from(String(mime || 'application/octet-stream').slice(0, 120), 'utf8');
  if (m.length > 255) throw new TypeError('MIME-Typ zu lang');
  return seal(key, Buffer.concat([Buffer.from([m.length]), m, Buffer.from(content)]), { aad: 'planwerk:blob:' + id, prefix: PLWB });
}

function planwerkBlobOpen(raw, key, id) {
  const plain = open(key, raw, { aad: 'planwerk:blob:' + id, prefix: PLWB, what: 'Anhang' });
  const ml = plain[0];
  if (plain.length < 1 + ml) throw new VaultError('CORRUPT', 'Anhang ist beschädigt', { reason: 'format' });
  return { mime: plain.subarray(1, 1 + ml).toString('utf8'), data: plain.subarray(1 + ml) };
}

module.exports = {
  PLANWERK_FILES,
  readPlanwerkKey,
  writePlanwerkKey,
  planwerkKeyId,
  planwerkWrapRecovery,
  planwerkUnwrapRecovery,
  readPlanwerkRecovery,
  writePlanwerkRecovery,
  sealPlanwerkJson,
  openPlanwerkJson,
  planwerkExportSeal,
  planwerkExportOpen,
  planwerkBundleWrite,
  planwerkBundleHeader,
  planwerkBundleRead,
  planwerkBlobId,
  planwerkBlobSeal,
  planwerkBlobOpen,
};
