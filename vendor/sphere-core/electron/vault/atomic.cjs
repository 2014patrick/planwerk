'use strict';
// Atomares Schreiben mit Zurücklesen und Sicherung.
//
// Ablauf von writeFileAtomic(datei, daten, { verify, backup }):
//   1. in eine eigene Temp-Datei neben der Zieldatei schreiben (exklusiv angelegt) und fsync
//   2. Temp-Datei zurücklesen: Bytes müssen gleich sein, verify(bytes) darf nicht werfen (z. B. Entschlüsseln)
//   3. optional: bisherige Datei als Sicherung «<datei><backup>» ablegen – aber nur, wenn sie selbst noch
//      gültig ist (verify). Eine beschädigte Datei überschreibt nie eine gute Sicherung.
//   4. Temp-Datei atomar an den Platz der Zieldatei umbenennen (Windows: Wiederholungen bei kurzen Sperren
//      durch Virenscanner oder Sync-Programme), danach den Ordner fsync-en (nicht unter Windows)
// Schlägt etwas vor Schritt 4 fehl, bleibt die Zieldatei unverändert (VaultError VERIFY_FAILED bzw. der Fehler
// des Dateisystems). Ein Absturz mittendrin hinterlässt höchstens eine Temp-Datei (cleanupTemps beim Start).

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('./fs.cjs');
const { VaultError } = require('./errors.cjs');

const fsp = fs.promises;
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const delay = (i) => 80 + i * 40;

const tmpName = (file) => `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
const toBytes = (data) => (Buffer.isBuffer(data) ? data : typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data));

function verifyFailed(e) {
  return new VaultError('VERIFY_FAILED', `Gegenprobe nach dem Schreiben fehlgeschlagen – nichts wurde ersetzt (${e && e.message ? e.message : e})`, { cause: e });
}

// ------------------------------------------------------------------ asynchron

async function writeDurable(file, bytes, mode) {
  const fh = await fsp.open(file, 'wx', mode);
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** Umbenennen mit Wiederholungen (Windows: Virenscanner/Sync-Clients sperren Dateien kurz). */
async function renameRetry(from, to, attempts = 25) {
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (e) {
      if (!RETRY_CODES.has(e.code) || i >= attempts - 1) throw e;
      await sleep(delay(i));
    }
  }
}

async function fsyncDir(dir) {
  if (process.platform === 'win32') return;
  let fh;
  try {
    fh = await fsp.open(dir, 'r');
    await fh.sync();
  } catch {
    /* nicht überall möglich – egal */
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

async function rotateBackup(file, suffix, verify, mode, attempts) {
  let cur;
  try {
    cur = await fsp.readFile(file);
  } catch (e) {
    if (e.code === 'ENOENT') return 'none';
    throw e;
  }
  if (verify) {
    try {
      await verify(cur);
    } catch {
      return 'kept'; // bisherige Datei ist selbst beschädigt: vorhandene Sicherung nicht überschreiben
    }
  }
  const bak = file + suffix;
  const tmp = tmpName(bak);
  try {
    await writeDurable(tmp, cur, mode);
    await renameRetry(tmp, bak, attempts);
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
  return 'written';
}

/**
 * Schreibt atomar mit Gegenprobe.
 * @param {string} file
 * @param {Buffer|string} data
 * @param {{ verify?: (bytes: Buffer) => unknown, backup?: string|null, mode?: number, attempts?: number }} [o]
 *   verify: wird mit den zurückgelesenen Bytes aufgerufen (darf async sein) und wirft, wenn sie ungültig sind
 *   backup: Endung der Sicherung der bisherigen Datei, z. B. '.bak' (Standard: keine Sicherung)
 * @returns {Promise<{ file: string, bytes: number, backup: 'none'|'written'|'kept' }>}
 */
async function writeFileAtomic(file, data, o = {}) {
  const { verify = null, backup = null, mode = 0o600, attempts = 25 } = o;
  const bytes = toBytes(data);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  let done = false;
  try {
    await writeDurable(tmp, bytes, mode);
    const back = await fsp.readFile(tmp);
    if (!back.equals(bytes)) throw verifyFailed(new Error('gelesene Bytes weichen ab'));
    if (verify) {
      try {
        await verify(back);
      } catch (e) {
        throw verifyFailed(e);
      }
    }
    const b = backup ? await rotateBackup(file, backup, verify, mode, attempts) : 'none';
    await renameRetry(tmp, file, attempts);
    done = true;
    await fsyncDir(path.dirname(file));
    return { file, bytes: bytes.length, backup: b };
  } finally {
    if (!done) await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

/**
 * Liest die erste gültige Datei der Liste (z. B. [datei, datei + '.bak']).
 * @template T
 * @param {string[]} files
 * @param {(bytes: Buffer, file: string) => T|Promise<T>} parse wirft bei ungültigem Inhalt
 * @returns {Promise<{ value: T, file: string, problems: string[] }>}
 */
async function readFirstValid(files, parse) {
  const problems = [];
  let missing = 0;
  for (const f of files) {
    let buf;
    try {
      buf = await fsp.readFile(f);
    } catch (e) {
      if (e.code === 'ENOENT') missing++;
      problems.push(`${path.basename(f)}: ${e.code === 'ENOENT' ? 'fehlt' : e.message}`);
      continue;
    }
    try {
      return { value: await parse(buf, f), file: f, problems };
    } catch (e) {
      problems.push(`${path.basename(f)}: ${e && e.message ? e.message : e}`);
    }
  }
  throw noneReadable(problems, missing === files.length);
}

function noneReadable(problems, allMissing) {
  const err = new VaultError(allMissing ? 'MISSING' : 'CORRUPT', `Keine lesbare Datei gefunden (${problems.join('; ')})`);
  err.problems = problems;
  return err;
}

// ------------------------------------------------------------------ synchron (für kleine Dateien: Kopf, Schlüssel)

function writeDurableSync(file, bytes, mode) {
  const fd = fs.openSync(file, 'wx', mode);
  try {
    let off = 0;
    while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function renameRetrySync(from, to, attempts = 10) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (!RETRY_CODES.has(e.code) || i >= attempts - 1) throw e;
      sleepSync(delay(i));
    }
  }
}

function fsyncDirSync(dir) {
  if (process.platform === 'win32') return;
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch {
    /* egal */
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* egal */
      }
    }
  }
}

function rotateBackupSync(file, suffix, verify, mode, attempts) {
  let cur;
  try {
    cur = fs.readFileSync(file);
  } catch (e) {
    if (e.code === 'ENOENT') return 'none';
    throw e;
  }
  if (verify) {
    try {
      verify(cur);
    } catch {
      return 'kept';
    }
  }
  const bak = file + suffix;
  const tmp = tmpName(bak);
  try {
    writeDurableSync(tmp, cur, mode);
    renameRetrySync(tmp, bak, attempts);
  } finally {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* egal */
    }
  }
  return 'written';
}

/** Wie writeFileAtomic, aber synchron (verify muss synchron sein). */
function writeFileAtomicSync(file, data, o = {}) {
  const { verify = null, backup = null, mode = 0o600, attempts = 10 } = o;
  const bytes = toBytes(data);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  let done = false;
  try {
    writeDurableSync(tmp, bytes, mode);
    const back = fs.readFileSync(tmp);
    if (!back.equals(bytes)) throw verifyFailed(new Error('gelesene Bytes weichen ab'));
    if (verify) {
      let r;
      try {
        r = verify(back);
      } catch (e) {
        throw verifyFailed(e);
      }
      if (r && typeof r.then === 'function') throw new TypeError('writeFileAtomicSync: verify muss synchron sein');
    }
    const b = backup ? rotateBackupSync(file, backup, verify, mode, attempts) : 'none';
    renameRetrySync(tmp, file, attempts);
    done = true;
    fsyncDirSync(path.dirname(file));
    return { file, bytes: bytes.length, backup: b };
  } finally {
    if (!done) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* egal */
      }
    }
  }
}

/** Synchrones Gegenstück zu readFirstValid (parse muss synchron sein). */
function readFirstValidSync(files, parse) {
  const problems = [];
  let missing = 0;
  for (const f of files) {
    let buf;
    try {
      buf = fs.readFileSync(f);
    } catch (e) {
      if (e.code === 'ENOENT') missing++;
      problems.push(`${path.basename(f)}: ${e.code === 'ENOENT' ? 'fehlt' : e.message}`);
      continue;
    }
    try {
      return { value: parse(buf, f), file: f, problems };
    } catch (e) {
      problems.push(`${path.basename(f)}: ${e && e.message ? e.message : e}`);
    }
  }
  throw noneReadable(problems, missing === files.length);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Entfernt liegengebliebene Temp-Dateien einer Datei nach einem Absturz: «<name>.tmp», «<name>.<hex>.tmp»,
 * «<name>.bak.tmp», «<name>.bak.<hex>.tmp» (Formen der Apps und dieses Moduls). Nur beim Start bzw. vor dem
 * ersten Schreiben aufrufen. Ergebnis: Anzahl entfernter Dateien.
 * @param {string} file
 * @param {{ olderThanMs?: number, now?: number }} [o]
 */
function cleanupTemps(file, o = {}) {
  const { olderThanMs = 0, now = Date.now() } = o;
  const dir = path.dirname(file);
  const re = new RegExp(`^${escapeRe(path.basename(file))}(?:\\.bak)?(?:\\.[0-9a-f]{6,32})?\\.tmp$`);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names) {
    if (!re.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.lstatSync(full);
      if (!st.isFile() || now - st.mtimeMs < olderThanMs) continue;
      fs.rmSync(full, { force: true });
      n++;
    } catch {
      /* egal */
    }
  }
  return n;
}

module.exports = {
  writeFileAtomic,
  writeFileAtomicSync,
  readFirstValid,
  readFirstValidSync,
  renameRetry,
  renameRetrySync,
  cleanupTemps,
};
