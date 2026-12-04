'use strict';
// Verschlüsselter Tresor einer App – Aufbau wie Zenit 1.x, über ein Profil für jede App nutzbar.
//
//   <kopf>            z. B. tresor.json: scrypt-Parameter + mit dem Passwort eingepackter Datenschlüssel,
//                     optional zusätzlich mit dem Wiederherstellungsschlüssel eingepackt («recovery»)
//   <kopf>.bak        zweite Kopie des Kopfs (er ist der einzige Weg zum Datenschlüssel)
//   <daten>           z. B. daten.bin: alle Daten (JSON), AES-256-GCM mit dem Datenschlüssel
//   <daten>.bak       letzter geprüfter Stand (automatische Wiederherstellung bei Defekt)
//   <gerät>           optional, z. B. geraet.key: Datenschlüssel mit dem Windows-Schutz an dieses Konto gebunden
//
// Jeder Schreibvorgang: verschlüsseln → Temp-Datei → zurücklesen und prüfen (entschlüsseln bzw. Hülle mit dem
// neuen Geheimnis öffnen) → bisherige Datei als .bak sichern (nur wenn sie selbst gültig ist) → atomar
// umbenennen. Ein Absturz mittendrin hinterlässt immer eine lesbare Datei.
//
// Die Schnittstelle entspricht createVault() aus Zenit 1.4 (gleiche Methoden, Fehlercodes und Meldungen).

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('./fs.cjs');
const { VaultError } = require('./errors.cjs');
const { SCRYPT_DEFAULT, checkScrypt } = require('./kdf.cjs');
const { sealJson, openJson } = require('./aead.cjs');
const { newDataKey, isWrapBlock, wrapKey, unwrapKey, wrapMatches } = require('./keywrap.cjs');
const { recoverySecret, RECOVERY_FORMAT_HINT } = require('./recovery.cjs');
const { writeFileAtomic, writeFileAtomicSync, readFirstValid, cleanupTemps } = require('./atomic.cjs');
const { fromB64, equalBytes, wipe } = require('./bytes.cjs');
const { checkProfile } = require('./profiles.cjs');
const { protectKey, unprotectKey } = require('./device.cjs');

/**
 * @param {object} o
 * @param {string} o.dir Datenordner
 * @param {object} o.profile ZENIT_PROFILE oder sphereProfile('<app>')
 * @param {{ available(): boolean, encrypt(text: string): any, decrypt(b: Buffer): any }|null} [o.device]
 *        Geräte-Schutz (createDeviceProtection), available() muss synchron sein
 * @param {object} [o.kdf] scrypt-Parameter für neue Hüllen (Standard N=2^17)
 * @param {number} [o.minPasswordLength] Standard 8
 * @param {() => Date} [o.now]
 */
function createTresor(o = {}) {
  if (typeof o.dir !== 'string' || !o.dir) throw new TypeError('createTresor: dir fehlt');
  if (!o.profile) throw new TypeError('createTresor: profile fehlt (ZENIT_PROFILE oder sphereProfile(appId))');
  const P = checkProfile(o.profile);
  const dir = o.dir;
  const device = o.device || null;
  const kdf = checkScrypt(o.kdf || SCRYPT_DEFAULT);
  const minPw = Number.isInteger(o.minPasswordLength) && o.minPasswordLength > 0 ? o.minPasswordLength : 8;
  const now = typeof o.now === 'function' ? o.now : () => new Date();

  const headerPath = path.join(dir, P.files.header);
  const headerBakPath = headerPath + '.bak';
  const dataPath = path.join(dir, P.files.data);
  const devicePath = path.join(dir, P.files.device);
  const dataOpts = { aad: P.aad.data, prefix: Buffer.from(P.magic, 'latin1'), what: 'Datendatei' };
  const wrapOpts = { aad: P.aad.wrap };
  const recOpts = { aad: P.aad.recovery };

  let dataKey = null; // Buffer, nur im entsperrten Zustand
  let writeChain = Promise.resolve();
  let headerChain = Promise.resolve();
  let failedAttempts = 0;
  let lockedUntil = 0;
  let cleaned = false;

  const iso = () => now().toISOString();
  const nowMs = () => now().getTime();
  const locked = () => new VaultError('LOCKED', 'Tresor ist gesperrt');

  /** Kopf-Änderungen nacheinander (sonst überschreibt eine die andere). */
  function withHeaderLock(fn) {
    const p = headerChain.then(fn, fn);
    headerChain = p.catch(() => {});
    return p;
  }

  function exists() {
    return fs.existsSync(headerPath) || fs.existsSync(headerBakPath);
  }

  function parseHeader(buf) {
    let h;
    try {
      h = JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf));
    } catch (e) {
      throw new VaultError('CORRUPT', 'Tresor-Kopfdatei ist beschädigt', { cause: e, reason: 'format' });
    }
    if (
      !h ||
      typeof h !== 'object' ||
      h.format !== P.header.format ||
      h.version !== P.header.version ||
      (P.header.app !== undefined && h.app !== P.header.app) ||
      !h.kdf ||
      h.kdf.name !== 'scrypt'
    ) {
      throw new VaultError('CORRUPT', 'Unbekanntes Tresor-Format', { reason: 'format' });
    }
    if (!isWrapBlock(h)) throw new VaultError('CORRUPT', 'Ungültige Tresor-Parameter', { reason: 'format' });
    return h;
  }

  const headerText = (h) => JSON.stringify(h, null, 2);

  /** Liest den Kopf; ist er defekt oder fehlt er, wird die Kopie verwendet (und der Kopf daraus repariert). */
  function readHeader() {
    try {
      return parseHeader(fs.readFileSync(headerPath));
    } catch (e) {
      if (!fs.existsSync(headerBakPath)) {
        if (e && e.code === 'ENOENT') throw new VaultError('MISSING', 'Kein Tresor vorhanden');
        throw e;
      }
      const h = parseHeader(fs.readFileSync(headerBakPath));
      try {
        writeFileAtomicSync(headerPath, headerText(h), { verify: parseHeader });
      } catch {
        /* Reparatur beim nächsten Mal */
      }
      return h;
    }
  }

  /** Kopf schreiben: zuerst mit Gegenprobe (check öffnet z. B. die neue Hülle von der Platte), dann die Kopie. */
  async function writeHeader(h, check) {
    const text = headerText(h);
    await writeFileAtomic(headerPath, text, {
      verify: async (b) => {
        const back = parseHeader(b);
        if (check) await check(back);
      },
    });
    try {
      await writeFileAtomic(headerBakPath, text, { verify: parseHeader });
    } catch {
      /* Die Kopie ist Reserve: der Kopf selbst ist geschrieben und geprüft. Nächster Schreibvorgang versucht es wieder. */
    }
  }

  const mustMatch = (secret, key, opts, which = (h) => h) => async (h) => {
    if (!(await wrapMatches(which(h), secret, key, opts))) throw new Error('Hülle lässt sich mit dem neuen Geheimnis nicht öffnen');
  };

  function cleanupOnce() {
    if (cleaned) return;
    cleaned = true;
    for (const f of [headerPath, dataPath, devicePath]) cleanupTemps(f, { olderThanMs: 60_000 });
  }

  // ------------------------------------------------------------------ Daten

  const pack = (key, obj) => sealJson(key, obj, dataOpts);
  const verifyData = (key) => (b) => {
    openJson(key, b, dataOpts);
  };

  async function loadWithKey(key) {
    try {
      const r = await readFirstValid([dataPath, dataPath + '.bak'], (b) => openJson(key, b, dataOpts));
      return { data: r.value, restoredFromBackup: r.file !== dataPath, problems: r.problems };
    } catch (e) {
      throw new VaultError('CORRUPT', `Keine lesbare Datendatei gefunden (${(e.problems || [e.message]).join('; ')})`, { cause: e });
    }
  }

  function setKey(key) {
    if (dataKey && dataKey !== key) dataKey.fill(0);
    dataKey = key;
  }

  /** Verwaiste Dateien (Daten ohne Kopf, z. B. nach einem Absturz beim Anlegen) nie überschreiben, sondern beiseitelegen. */
  function moveOrphansAside() {
    const stamp = iso().replace(/[:.]/g, '-');
    for (const f of [dataPath, dataPath + '.bak', devicePath]) {
      if (fs.existsSync(f)) fs.renameSync(f, `${f}.verwaist-${stamp}`);
    }
  }

  async function create(password, initialData) {
    if (exists()) throw new VaultError('EXISTS', 'Es existiert bereits ein Tresor');
    if (typeof password !== 'string' || password.length < minPw) throw new VaultError('WEAK', 'Passwort zu kurz');
    fs.mkdirSync(dir, { recursive: true });
    cleanupOnce();
    moveOrphansAside();
    const key = newDataKey();
    try {
      const wrapped = await wrapKey(key, password, { ...wrapOpts, kdf });
      // Erst Daten schreiben, dann Kopf – so gibt es nie einen Kopf ohne Daten.
      await writeFileAtomic(dataPath, pack(key, initialData), { verify: verifyData(key) });
      const h = { format: P.header.format, version: P.header.version };
      if (P.header.app !== undefined) h.app = P.header.app;
      await writeHeader({ ...h, createdAt: iso(), ...wrapped }, mustMatch(password, key, wrapOpts));
    } catch (e) {
      wipe(key);
      throw e;
    }
    setKey(key);
    return initialData;
  }

  // ------------------------------------------------------------------ Fehlversuche

  function throttleCheck() {
    const t = nowMs();
    if (t < lockedUntil) throw new VaultError('THROTTLED', `Zu viele Fehlversuche. Bitte ${Math.ceil((lockedUntil - t) / 1000)} s warten.`);
  }

  function registerFailure() {
    failedAttempts++;
    const wait = Math.min(60, 2 ** Math.max(0, failedAttempts - 2)) * 1000;
    if (failedAttempts >= 3) lockedUntil = nowMs() + wait;
  }

  // ------------------------------------------------------------------ Entsperren

  async function unlock(password) {
    throttleCheck();
    const header = readHeader();
    const key = await unwrapKey(header, String(password ?? ''), wrapOpts);
    if (!key) {
      registerFailure();
      throw new VaultError('WRONG_PASSWORD', 'Falsches Passwort');
    }
    failedAttempts = 0;
    let res;
    try {
      res = await loadWithKey(key);
    } catch (e) {
      wipe(key);
      throw e;
    }
    setKey(key);
    cleanupOnce();
    return res;
  }

  function deviceAvailable() {
    try {
      return !!device && device.available() === true;
    } catch {
      return false;
    }
  }

  function hasDeviceKey() {
    return deviceAvailable() && fs.existsSync(devicePath);
  }

  async function unlockWithDevice() {
    if (!hasDeviceKey()) throw new VaultError('NO_DEVICE_KEY', 'Kein gespeicherter Geräteschlüssel');
    const { key, shouldReEncrypt } = await unprotectKey(device, fs.readFileSync(devicePath));
    let res;
    try {
      res = await loadWithKey(key);
    } catch (e) {
      wipe(key);
      throw e;
    }
    setKey(key);
    cleanupOnce();
    if (shouldReEncrypt) await setRemember(true).catch(() => {});
    return res;
  }

  function removeDeviceKeyFile() {
    if (!fs.existsSync(devicePath)) return;
    try {
      const size = fs.statSync(devicePath).size;
      fs.writeFileSync(devicePath, crypto.randomBytes(Math.max(256, size)));
    } catch {
      /* Überschreiben ist best effort */
    }
    fs.rmSync(devicePath, { force: true });
  }

  async function setRemember(on) {
    if (!dataKey) throw locked();
    if (!on) {
      removeDeviceKeyFile();
      return;
    }
    if (!deviceAvailable()) throw new VaultError('NO_DEVICE', 'Windows-Schutz (DPAPI) ist nicht verfügbar');
    const key = Buffer.from(dataKey);
    try {
      const blob = await protectKey(device, key);
      await writeFileAtomic(devicePath, blob, {
        verify: async (b) => {
          const r = await unprotectKey(device, b);
          const ok = equalBytes(r.key, key);
          wipe(r.key);
          if (!ok) throw new Error('Geräteschlüssel passt nicht');
        },
      });
    } finally {
      wipe(key);
    }
  }

  function changePassword(oldPassword, newPassword) {
    return withHeaderLock(async () => {
      if (!dataKey) throw locked();
      if (typeof newPassword !== 'string' || newPassword.length < minPw) throw new VaultError('WEAK', 'Neues Passwort zu kurz');
      throttleCheck();
      const header = readHeader();
      const key = Buffer.from(dataKey);
      try {
        if (!(await wrapMatches(header, String(oldPassword ?? ''), key, wrapOpts))) {
          registerFailure();
          throw new VaultError('WRONG_PASSWORD', 'Aktuelles Passwort ist falsch');
        }
        failedAttempts = 0;
        const wrapped = await wrapKey(key, newPassword, { ...wrapOpts, kdf });
        await writeHeader({ ...header, ...wrapped, changedAt: iso() }, mustMatch(newPassword, key, wrapOpts));
      } finally {
        wipe(key);
      }
    });
  }

  /** Prüft das aktuelle Passwort (für heikle Aktionen im entsperrten Zustand). */
  async function verifyPassword(password) {
    if (!dataKey) throw locked();
    throttleCheck();
    const key = Buffer.from(dataKey);
    let ok;
    try {
      ok = await wrapMatches(readHeader(), String(password ?? ''), key, wrapOpts);
    } finally {
      wipe(key);
    }
    if (!ok) {
      registerFailure();
      throw new VaultError('WRONG_PASSWORD', 'Passwort ist falsch');
    }
    failedAttempts = 0;
    return true;
  }

  // ------------------------------------------------------------------ Wiederherstellungsschlüssel

  function recoveryInfo() {
    try {
      const h = readHeader();
      if (!isWrapBlock(h.recovery)) return { exists: false };
      return { exists: true, createdAt: h.recovery.createdAt || null };
    } catch {
      return { exists: false };
    }
  }

  /** Legt den Wiederherstellungsschlüssel fest (ersetzt einen alten). Nur entsperrt. */
  function setRecovery(code) {
    return withHeaderLock(async () => {
      if (!dataKey) throw locked();
      const secret = recoverySecret(code, P.recovery);
      if (!secret) throw new VaultError('BAD_RECOVERY', 'Ungültiger Wiederherstellungsschlüssel');
      const key = Buffer.from(dataKey);
      try {
        const wrapped = await wrapKey(key, secret, { ...recOpts, kdf });
        const header = readHeader();
        await writeHeader({ ...header, recovery: { ...wrapped, createdAt: iso() } }, mustMatch(secret, key, recOpts, (h) => h.recovery));
        return recoveryInfo();
      } finally {
        wipe(key);
        if (Buffer.isBuffer(secret)) wipe(secret);
      }
    });
  }

  function removeRecovery() {
    return withHeaderLock(async () => {
      if (!dataKey) throw locked();
      const header = readHeader();
      if (!header.recovery) return recoveryInfo();
      const { recovery: _r, ...rest } = header;
      await writeHeader({ ...rest, changedAt: iso() });
      return recoveryInfo();
    });
  }

  /** Passwort vergessen: mit dem Wiederherstellungsschlüssel entsperren und ein neues Passwort setzen. */
  function unlockWithRecovery(code, newPassword) {
    return withHeaderLock(async () => {
      throttleCheck();
      const secret = recoverySecret(code, P.recovery);
      if (!secret) throw new VaultError('BAD_RECOVERY', RECOVERY_FORMAT_HINT[P.recovery]);
      if (typeof newPassword !== 'string' || newPassword.length < minPw) throw new VaultError('WEAK', `Neues Passwort zu kurz (mind. ${minPw} Zeichen)`);
      const header = readHeader();
      if (!isWrapBlock(header.recovery)) throw new VaultError('NO_RECOVERY', 'Für diesen Tresor wurde kein Wiederherstellungsschlüssel eingerichtet.');
      let key;
      try {
        key = await unwrapKey(header.recovery, secret, recOpts);
      } finally {
        if (Buffer.isBuffer(secret)) wipe(secret);
      }
      if (!key) {
        registerFailure();
        throw new VaultError('WRONG_RECOVERY', 'Wiederherstellungsschlüssel ist falsch');
      }
      failedAttempts = 0;
      try {
        // Erst prüfen, dass die Daten lesbar sind – dann erst das Passwort ersetzen.
        const res = await loadWithKey(key);
        const wrapped = await wrapKey(key, newPassword, { ...wrapOpts, kdf });
        const t = iso();
        await writeHeader({ ...header, ...wrapped, changedAt: t, recoveredAt: t }, mustMatch(newPassword, key, wrapOpts));
        setKey(key);
        cleanupOnce();
        return res;
      } catch (e) {
        wipe(key);
        throw e;
      }
    });
  }

  // ------------------------------------------------------------------ Speichern

  /** Speichert serialisiert (keine parallelen Schreibvorgänge). */
  function save(obj) {
    if (!dataKey) return Promise.reject(locked());
    const key = Buffer.from(dataKey); // Kopie: Sperren während des Schreibens darf die Prüfung nicht stören
    let buf;
    try {
      buf = pack(key, obj);
    } catch (e) {
      wipe(key);
      return Promise.reject(e);
    }
    const run = async () => {
      try {
        await writeFileAtomic(dataPath, buf, { verify: verifyData(key), backup: '.bak' });
      } finally {
        wipe(key);
      }
    };
    writeChain = writeChain.then(run, run);
    return writeChain;
  }

  function flush() {
    return writeChain.catch(() => {});
  }

  function lock() {
    if (dataKey) dataKey.fill(0);
    dataKey = null;
  }

  function isUnlocked() {
    return !!dataKey;
  }

  // ------------------------------------------------------------------ Sicherung (eine Datei mit Kopf + Daten)

  async function exportBackup(targetFile, obj) {
    if (!dataKey) throw locked();
    const key = Buffer.from(dataKey);
    try {
      const header = readHeader();
      const payload = pack(key, obj).toString('base64');
      const b = { format: P.backup.format, version: P.backup.version };
      if (P.backup.app !== undefined) b.app = P.backup.app;
      const text = JSON.stringify({ ...b, exportedAt: iso(), header, payload });
      await writeFileAtomic(targetFile, text, {
        verify: (bytes) => {
          const raw = JSON.parse(bytes.toString('utf8'));
          openJson(key, fromB64(raw.payload, { what: 'Sicherung' }), dataOpts);
        },
      });
    } finally {
      wipe(key);
    }
  }

  /** Liest eine Sicherung mit dem Passwort oder dem Wiederherstellungsschlüssel, der damals galt. */
  async function readBackup(file, password) {
    let raw;
    try {
      raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    } catch (e) {
      throw new VaultError('CORRUPT', 'Keine gültige Sicherungsdatei', { cause: e });
    }
    if (!raw || raw.format !== P.backup.format || raw.version !== P.backup.version || (P.backup.app !== undefined && raw.app !== P.backup.app)) {
      throw new VaultError('CORRUPT', 'Keine gültige Sicherungsdatei');
    }
    let key = isWrapBlock(raw.header) ? await unwrapKey(raw.header, String(password ?? ''), wrapOpts) : null;
    if (!key && raw.header && isWrapBlock(raw.header.recovery)) {
      const secret = recoverySecret(password, P.recovery);
      if (secret) {
        try {
          key = await unwrapKey(raw.header.recovery, secret, recOpts);
        } finally {
          if (Buffer.isBuffer(secret)) wipe(secret);
        }
      }
    }
    if (!key) throw new VaultError('WRONG_PASSWORD', 'Passwort bzw. Wiederherstellungsschlüssel der Sicherung ist falsch');
    try {
      return openJson(key, fromB64(raw.payload, { what: 'Sicherung' }), dataOpts);
    } finally {
      wipe(key);
    }
  }

  return {
    dir,
    profile: P,
    exists,
    create,
    unlock,
    unlockWithDevice,
    hasDeviceKey,
    deviceAvailable,
    setRemember,
    changePassword,
    verifyPassword,
    recoveryInfo,
    setRecovery,
    removeRecovery,
    unlockWithRecovery,
    save,
    flush,
    lock,
    isUnlocked,
    exportBackup,
    readBackup,
  };
}

module.exports = { createTresor };
