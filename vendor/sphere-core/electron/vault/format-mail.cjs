'use strict';
// Format von Mail (bis 1.0.8): vault.json + verschlüsselte Dateien «MAIL1».
//
//   vault.json   { v: 1, mode: 'device',   created, device:   B64(DPAPI(B64(schlüssel))) }
//                { v: 1, mode: 'password', created, devicePw: B64(DPAPI(B64(JSON(innen)))) }  mit Windows-Schutz
//                { v: 1, mode: 'password', created, pw: innen }                               ohne Windows-Schutz
//                innen = { salt, N, r, p, iv, tag, ct }: scrypt(Passwort NFC, Salz 16 Byte) → AES-256-GCM,
//                AAD «mail-vault-wrap-v1»; geschrieben mit JSON.stringify(meta, null, 1)
//   Dateien      «MAIL1» | IV(12) | TAG(16) | Geheimtext, AAD = Name des Eintrags («json:<name>», «blob:<name>»)
//   Dateinamen   HMAC-SHA256(schlüssel, 'file:' + name) als Hex, die ersten 40 Zeichen
//
// createMailVault() hat dieselbe Schnittstelle wie die Klasse Vault in Mail 1.0.x und schreibt dasselbe Format.
// Zusätzlich (abwärtsverträglich – ältere Mail-Versionen lesen vault.json unverändert):
//   - vault.json wird mit Gegenprobe geschrieben und als vault.json.bak gesichert. Die Sicherung wird nur benutzt,
//     wenn vault.json da, aber unlesbar ist – nach «Lokale Daten löschen» (vault.json entfernt) kommt nichts zurück.
//   - optional ein Wiederherstellungsschlüssel (Feld «recovery», Format 'zenit', AAD «mail-vault-recovery-v1»).
//     Er rettet die Daten auch im Geräte-Modus, wenn der Windows-Schutz nicht mehr passt. Achtung: Mail 1.0.x
//     entfernt das Feld, wenn es selbst das Passwort ändert (nur bei einem Zurückgehen auf eine alte Version).

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('./fs.cjs');
const { VaultError } = require('./errors.cjs');
const { checkScrypt } = require('./kdf.cjs');
const { seal, open } = require('./aead.cjs');
const { fromB64, equalBytes, wipe } = require('./bytes.cjs');
const { writeFileAtomic, writeFileAtomicSync, readFirstValidSync } = require('./atomic.cjs');
const { newDataKey, wrapKey, unwrapKey, wrapMatches, isWrapBlock } = require('./keywrap.cjs');
const { recoverySecret, RECOVERY_FORMAT_HINT } = require('./recovery.cjs');
const { deviceUsable } = require('./device.cjs');

const MAIL_VAULT_FILE = 'vault.json';
const MAIL_MAGIC = Buffer.from('MAIL1', 'latin1');
const MAIL_WRAP_AAD = 'mail-vault-wrap-v1';
const MAIL_RECOVERY_AAD = 'mail-vault-recovery-v1';
const MAIL_SCRYPT = Object.freeze({ name: 'scrypt', N: 1 << 17, r: 8, p: 1, keyLen: 32 });

// ------------------------------------------------------------------ Dateien

/** Verschlüsselt einen Eintrag wie Mail (name = AAD, z. B. 'json:accounts'). */
function sealMailFile(key, name, plain) {
  return seal(key, plain, { aad: String(name), prefix: MAIL_MAGIC });
}

/** Entschlüsselt einen Eintrag von Mail. */
function openMailFile(key, name, data) {
  return open(key, data, { aad: String(name), prefix: MAIL_MAGIC, what: 'Datei' });
}

/** Dateiname eines Eintrags (verrät nichts über den Inhalt). */
function mailFileId(key, name) {
  return crypto.createHmac('sha256', key).update('file:' + name).digest('hex').slice(0, 40);
}

// ------------------------------------------------------------------ vault.json

/** Mail-Hülle «innen» → Standard-Hülle und zurück. */
function innerToBlock(inner) {
  const i = inner || {};
  return { kdf: { name: 'scrypt', N: i.N, r: i.r, p: i.p, keyLen: 32, salt: i.salt }, wrapped: { iv: i.iv, tag: i.tag, ct: i.ct } };
}

function blockToInner(block) {
  return { salt: block.kdf.salt, N: block.kdf.N, r: block.kdf.r, p: block.kdf.p, ...block.wrapped };
}

/** Liest und prüft vault.json (Buffer oder Text). */
function parseMailMeta(buf) {
  let m;
  try {
    m = JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf));
  } catch (e) {
    throw new VaultError('CORRUPT', 'Tresor-Datei ist beschädigt', { cause: e, reason: 'format' });
  }
  if (!m || typeof m !== 'object' || m.v !== 1) throw new VaultError('CORRUPT', 'Unbekanntes Tresor-Format', { reason: 'format' });
  const ok =
    (m.mode === 'device' && typeof m.device === 'string') ||
    (m.mode === 'password' && (typeof m.devicePw === 'string' || isWrapBlock(innerToBlock(m.pw))));
  if (!ok) throw new VaultError('CORRUPT', 'Tresor-Datei ist unvollständig', { reason: 'format' });
  return m;
}

/**
 * Tresor im Format von Mail – gleiche Methoden wie die Klasse Vault in Mail 1.0.x.
 * @param {string} dir Datenordner (userData)
 * @param {{ available(): boolean|Promise<boolean>, encrypt(text: string): any, decrypt(b: Buffer): any }|null} safe
 *        Windows-Schutz: createDeviceProtection(safeStorage) oder das bisherige deviceCrypto-Objekt von Mail
 * @param {{ kdf?: object, now?: () => Date }} [o]
 */
function createMailVault(dir, safe, o = {}) {
  const file = path.join(dir, MAIL_VAULT_FILE);
  const bakFile = file + '.bak';
  const kdf = checkScrypt(o.kdf || MAIL_SCRYPT);
  const now = typeof o.now === 'function' ? o.now : () => new Date();
  const iso = () => now().toISOString();
  const nowMs = () => now().getTime();
  let key = null;
  let meta = null;
  let failed = 0;
  let blockedUntil = 0;
  let deviceAvail = false;
  let chain = Promise.resolve();

  /** Änderungen an vault.json nacheinander. */
  function serial(fn) {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  }

  async function init() {
    deviceAvail = await deviceUsable(safe);
    return status();
  }

  const deviceProtectionAvailable = () => deviceAvail;
  const metaText = (m) => JSON.stringify(m, null, 1);

  function load() {
    if (meta) return meta;
    if (!fs.existsSync(file)) return null; // nach «Lokale Daten löschen»: eine alte vault.json.bak zählt nicht
    const r = readFirstValidSync([file, bakFile], (b) => parseMailMeta(b));
    if (r.file !== file) {
      try {
        writeFileAtomicSync(file, metaText(r.value), { verify: parseMailMeta });
      } catch {
        /* Reparatur beim nächsten Mal */
      }
    }
    meta = r.value;
    return meta;
  }

  async function saveMeta(m, check) {
    const text = metaText(m);
    fs.mkdirSync(dir, { recursive: true });
    await writeFileAtomic(file, text, {
      verify: async (b) => {
        const back = parseMailMeta(b);
        if (check) await check(back);
      },
    });
    meta = m;
    try {
      await writeFileAtomic(bakFile, text, { verify: parseMailMeta });
    } catch {
      /* Die Kopie ist Reserve: vault.json selbst ist geschrieben und geprüft. */
    }
  }

  async function deviceWrap(buf) {
    // Windows-Schutz arbeitet mit Text: Base64 hinein, Ergebnis als Base64 in die JSON-Datei
    return Buffer.from(await safe.encrypt(buf.toString('base64'))).toString('base64');
  }

  async function deviceUnwrap(b64) {
    let text;
    try {
      const out = await safe.decrypt(fromB64(b64, { what: 'Geräte-Hülle' }));
      text = typeof out === 'string' ? out : out && out.result;
    } catch (e) {
      throw new VaultError('DEVICE_KEY_INVALID', 'Die lokalen Daten passen nicht zu diesem Windows-Konto oder PC', { cause: e });
    }
    try {
      return fromB64(text, { what: 'Geräte-Hülle' });
    } catch (e) {
      throw new VaultError('DEVICE_KEY_INVALID', 'Die lokalen Daten passen nicht zu diesem Windows-Konto oder PC', { cause: e });
    }
  }

  async function passwordInner(m) {
    if (!m.devicePw) return m.pw;
    const raw = await deviceUnwrap(m.devicePw);
    try {
      return JSON.parse(raw.toString('utf8'));
    } catch (e) {
      throw new VaultError('CORRUPT', 'Tresor-Datei ist beschädigt', { cause: e });
    } finally {
      wipe(raw);
    }
  }

  async function unwrapPassword(m, password) {
    return unwrapKey(innerToBlock(await passwordInner(m)), String(password), { aad: MAIL_WRAP_AAD });
  }

  function status() {
    const m = load();
    return {
      initialized: !!m,
      unlocked: !!key,
      mode: m ? m.mode : null,
      deviceProtection: deviceAvail,
      blockedForMs: Math.max(0, blockedUntil - nowMs()),
      recovery: !!m && isWrapBlock(m.recovery),
    };
  }

  function setKey(k) {
    if (key && key !== k) key.fill(0);
    key = k;
  }

  function requireKey() {
    if (!key) throw new VaultError('LOCKED', 'Gesperrt');
  }

  function throttle() {
    const wait = blockedUntil - nowMs();
    if (wait > 0) throw new VaultError('THROTTLED', `Zu viele Fehlversuche – bitte ${Math.ceil(wait / 1000)} s warten`);
  }

  function registerFailure() {
    failed += 1;
    if (failed >= 3) blockedUntil = nowMs() + Math.min(300000, 2000 * 2 ** (failed - 3));
  }

  const checkDevice = (k) => async (m) => {
    const back = await deviceUnwrap(m.device);
    const ok = equalBytes(back, k);
    wipe(back);
    if (!ok) throw new Error('Geräte-Hülle passt nicht');
  };

  async function storeWithPassword(k, password) {
    if (typeof password !== 'string' || password.length < 8) throw new VaultError('WEAK', 'Das App-Passwort muss mindestens 8 Zeichen lang sein');
    const inner = blockToInner(await wrapKey(k, password, { aad: MAIL_WRAP_AAD, kdf, saltLength: 16 }));
    const cur = meta;
    const m = { v: 1, mode: 'password', created: (cur && cur.created) || iso() };
    if (deviceAvail) m.devicePw = await deviceWrap(Buffer.from(JSON.stringify(inner)));
    else m.pw = inner;
    if (cur && cur.recovery) m.recovery = cur.recovery;
    await saveMeta(m, async (back) => {
      const got = await unwrapPassword(back, password);
      const ok = !!got && equalBytes(got, k);
      wipe(got);
      if (!ok) throw new Error('Passwort-Hülle passt nicht');
    });
  }

  async function storeWithDevice(k) {
    if (!deviceAvail) throw new VaultError('NO_DEVICE', 'Windows-Schutz (DPAPI) nicht verfügbar – bitte ein App-Passwort festlegen');
    const cur = meta;
    const m = { v: 1, mode: 'device', created: (cur && cur.created) || iso(), device: await deviceWrap(k) };
    if (cur && cur.recovery) m.recovery = cur.recovery;
    await saveMeta(m, checkDevice(k));
  }

  /** Neuer Tresor. Ohne Passwort nur, wenn der Windows-Schutz verfügbar ist. */
  function create(password) {
    return serial(async () => {
      if (load()) throw new VaultError('EXISTS', 'Tresor existiert bereits');
      const k = newDataKey();
      try {
        if (password) await storeWithPassword(k, password);
        else await storeWithDevice(k);
      } catch (e) {
        meta = null;
        wipe(k);
        throw e;
      }
      setKey(k);
      return status();
    });
  }

  /** Entsperren im Geräte-Modus (ohne Eingabe). */
  async function unlockDevice() {
    const m = load();
    if (!m) throw new VaultError('MISSING', 'Kein Tresor vorhanden');
    if (m.mode !== 'device') throw new VaultError('PASSWORD_REQUIRED', 'Passwort erforderlich');
    const k = await deviceUnwrap(m.device);
    if (k.length !== 32) {
      wipe(k);
      throw new VaultError('CORRUPT', 'Tresor beschädigt');
    }
    setKey(k);
    return status();
  }

  async function unlockPassword(password) {
    const m = load();
    if (!m || m.mode !== 'password') throw new VaultError('MISSING', 'Kein Passwort-Tresor');
    throttle();
    const k = await unwrapPassword(m, password);
    if (!k) {
      registerFailure();
      throw new VaultError('WRONG_PASSWORD', 'Falsches Passwort');
    }
    failed = 0;
    blockedUntil = 0;
    setKey(k);
    return status();
  }

  async function checkCurrent(password) {
    throttle();
    const got = await unwrapPassword(load(), password);
    const ok = !!got && !!key && equalBytes(got, key);
    wipe(got);
    if (!ok) {
      registerFailure();
      throw new VaultError('WRONG_PASSWORD', 'Falsches Passwort');
    }
    failed = 0;
    blockedUntil = 0;
  }

  function setPassword(newPassword, currentPassword) {
    return serial(async () => {
      requireKey();
      if (load().mode === 'password') await checkCurrent(currentPassword);
      const k = Buffer.from(key);
      try {
        await storeWithPassword(k, newPassword);
      } finally {
        wipe(k);
      }
      return status();
    });
  }

  function removePassword(currentPassword) {
    return serial(async () => {
      requireKey();
      if (load().mode !== 'password') return status();
      if (!deviceAvail) throw new VaultError('NO_DEVICE', 'Ohne Windows-Schutz kann das Passwort nicht entfernt werden');
      await checkCurrent(currentPassword);
      const k = Buffer.from(key);
      try {
        await storeWithDevice(k);
      } finally {
        wipe(k);
      }
      return status();
    });
  }

  function lock() {
    if (key) key.fill(0);
    key = null;
  }

  /** Verschlüsselt einen Puffer. `name` wird als AAD gebunden (kein Vertauschen von Dateien). */
  function encrypt(name, plain) {
    requireKey();
    return sealMailFile(key, name, plain);
  }

  function decrypt(name, data) {
    requireKey();
    return openMailFile(key, name, data);
  }

  /** Abgeleiteter Dateiname (HMAC), damit Namen nichts verraten. */
  function fileId(name) {
    requireKey();
    return mailFileId(key, name);
  }

  // -------------------------------------------------- Wiederherstellungsschlüssel (neu)

  function recoveryInfo() {
    let m = null;
    try {
      m = load();
    } catch {
      m = null;
    }
    return m && isWrapBlock(m.recovery) ? { exists: true, createdAt: m.recovery.createdAt || null } : { exists: false };
  }

  function setRecovery(code) {
    return serial(async () => {
      requireKey();
      const secret = recoverySecret(code, 'zenit');
      if (!secret) throw new VaultError('BAD_RECOVERY', 'Ungültiger Wiederherstellungsschlüssel');
      const k = Buffer.from(key);
      try {
        const block = await wrapKey(k, secret, { aad: MAIL_RECOVERY_AAD, kdf });
        await saveMeta({ ...load(), recovery: { ...block, createdAt: iso() } }, async (back) => {
          if (!(await wrapMatches(back.recovery, secret, k, { aad: MAIL_RECOVERY_AAD }))) throw new Error('Wiederherstellungs-Hülle passt nicht');
        });
      } finally {
        wipe(k);
      }
      return recoveryInfo();
    });
  }

  function removeRecovery() {
    return serial(async () => {
      requireKey();
      const m = load();
      if (!m.recovery) return recoveryInfo();
      const { recovery: _r, ...rest } = m;
      await saveMeta(rest);
      return recoveryInfo();
    });
  }

  /**
   * Mit dem Wiederherstellungsschlüssel öffnen und neu einpacken: mit neuem Passwort oder – ohne Passwort – mit
   * dem Windows-Schutz dieses PCs (z. B. neuer PC, «Local State» verloren).
   */
  function unlockWithRecovery(code, newPassword) {
    return serial(async () => {
      throttle();
      const secret = recoverySecret(code, 'zenit');
      if (!secret) throw new VaultError('BAD_RECOVERY', RECOVERY_FORMAT_HINT.zenit);
      const m = load();
      if (!m || !isWrapBlock(m.recovery)) throw new VaultError('NO_RECOVERY', 'Für diesen Tresor wurde kein Wiederherstellungsschlüssel eingerichtet.');
      const k = await unwrapKey(m.recovery, secret, { aad: MAIL_RECOVERY_AAD });
      if (!k) {
        registerFailure();
        throw new VaultError('WRONG_RECOVERY', 'Wiederherstellungsschlüssel ist falsch');
      }
      failed = 0;
      blockedUntil = 0;
      try {
        if (newPassword) await storeWithPassword(k, newPassword);
        else await storeWithDevice(k);
      } catch (e) {
        wipe(k);
        throw e;
      }
      setKey(k);
      return status();
    });
  }

  /** vault.json und Sicherung entfernen («Lokale Daten löschen»). */
  function removeFiles() {
    lock();
    meta = null;
    fs.rmSync(file, { force: true });
    fs.rmSync(bakFile, { force: true });
  }

  return {
    dir,
    init,
    status,
    deviceProtectionAvailable,
    create,
    unlockDevice,
    unlockPassword,
    setPassword,
    removePassword,
    lock,
    encrypt,
    decrypt,
    fileId,
    recoveryInfo,
    setRecovery,
    removeRecovery,
    unlockWithRecovery,
    removeFiles,
  };
}

module.exports = {
  MAIL_VAULT_FILE,
  MAIL_WRAP_AAD,
  MAIL_RECOVERY_AAD,
  MAIL_SCRYPT,
  sealMailFile,
  openMailFile,
  mailFileId,
  parseMailMeta,
  createMailVault,
};
