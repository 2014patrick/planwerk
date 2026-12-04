'use strict';
/**
 * Verschlüsselte Ablage des Arbeitsbereichs – aufgeteilt in viele kleine Dateien.
 *
 *   core.sbx         Einstellungen, Labels, Notizbücher, Geräte, Vorlagen …
 *   p/<id>.sbx       ein Projekt mit seinen Aufgaben
 *   n/<id>.sbx       eine Notiz (Text, Yjs-Zustand)
 *   journal.sbx      nur während eines Speichervorgangs über mehrere Dateien
 *   backups/planwerk-JJJJ-MM-TT.sbk   tägliche Sicherung (ganzer Stand, 14 Tage)
 *
 * Eine Änderung schreibt nur die betroffenen Dateien – Synology & Co. laden so
 * nicht jedes Mal alles hoch. Betrifft eine Änderung mehrere Dateien (z. B.
 * Aufgabe in ein anderes Projekt verschieben), wird zuerst ein Journal mit allen
 * neuen Ständen geschrieben. Bricht der Vorgang ab (Absturz, Stromausfall),
 * wird er beim nächsten Start aus dem Journal vollständig nachgeholt.
 *
 * Alle Dateien: AES-256-GCM, die Zusatzdaten (AAD) enthalten den Dateinamen –
 * eine Datei kann nicht unbemerkt gegen eine andere ausgetauscht werden.
 * Formate und Verschlüsselung kommen aus dem gemeinsamen Tresor-Kern (vendor/sphere-core,
 * byte-gleich wie bis Planwerk 1.2); jede geschriebene Datei wird zurückgelesen und geprüft.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const V = require('../vendor/sphere-core/electron/vault/index.cjs');
const { decryptJson, writeAtomic, writeJson } = require('./secure-file');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

const sha = (s) => crypto.createHash('sha256').update(s).digest('base64');

function coreOf(data) {
  const { projects, notes, ...core } = data;
  return core;
}

class WorkspaceStorage {
  /**
   * @param {object} o
   * @param {string} o.dir
   * @param {Buffer} o.key
   * @param {() => object|null} [o.recoveryWrap]  aktuelle Schlüsselhülle für Sicherungen
   * @param {number} [o.keepBackups]
   */
  constructor({ dir, key, recoveryWrap = () => null, keepBackups = 14 }) {
    this.dir = dir;
    this.key = key;
    this.recoveryWrap = recoveryWrap;
    this.keepBackups = keepBackups;
    this.data = null;
    this.dirty = new Set();
    this.hashes = new Map();
    this.timer = null;
    this.warnings = [];
    this.lastBackupDay = null;
    this.journalLeft = false;
    this.lastError = null;
  }

  // ------------------------------------------------------------ Pfade --
  get coreFile() { return path.join(this.dir, 'core.sbx'); }
  get journalFile() { return path.join(this.dir, 'journal.sbx'); }
  get legacyFile() { return path.join(this.dir, 'workspace.sbx'); }
  get backupDir() { return path.join(this.dir, 'backups'); }

  fileFor(k) {
    if (k === 'core') return { file: this.coreFile, aad: 'core' };
    const kind = k[0];
    const id = k.slice(2);
    if (!['p', 'n'].includes(kind) || k[1] !== ':' || !ID_RE.test(id)) throw new Error('Ungültiger Schlüssel ' + k);
    return { file: path.join(this.dir, kind, `${id}.sbx`), aad: k };
  }

  exists() {
    return fs.existsSync(this.coreFile) || fs.existsSync(this.legacyFile);
  }

  entity(k) {
    if (k === 'core') return coreOf(this.data);
    const id = k.slice(2);
    return (k[0] === 'p' ? this.data.projects[id] : this.data.notes[id]) || null;
  }

  // ------------------------------------------------------------ Laden --
  /**
   * @param {() => object} createFresh       neuer Arbeitsbereich
   * @param {(data) => void} [migrate]       Umbau alter Daten (vor dem ersten Speichern)
   * @returns {Promise<{data: object, legacy: boolean, fresh: boolean}>}
   */
  async load(createFresh, migrate = () => {}) {
    fs.mkdirSync(this.dir, { recursive: true });
    this.cleanupTemp();
    if (fs.existsSync(this.coreFile)) {
      this.data = await this.loadSplit();
      return { data: this.data, legacy: false, fresh: false };
    }
    if (fs.existsSync(this.legacyFile)) {
      // Version 1.0.x: alles in einer Datei
      const data = decryptJson(fs.readFileSync(this.legacyFile), this.key, 'workspace');
      migrate(data);
      this.data = data;
      this.writeAll();
      fs.renameSync(this.legacyFile, path.join(this.dir, 'workspace-1.0.sbx'));
      return { data, legacy: true, fresh: false };
    }
    const data = createFresh();
    this.data = data;
    this.writeAll();
    return { data, legacy: false, fresh: true };
  }

  cleanupTemp() {
    for (const sub of ['', 'p', 'n']) {
      let files = [];
      try { files = fs.readdirSync(path.join(this.dir, sub)); } catch { continue; }
      for (const f of files) if (f.endsWith('.tmp')) fs.rmSync(path.join(this.dir, sub, f), { force: true });
    }
  }

  read(k) {
    const { file, aad } = this.fileFor(k);
    return decryptJson(fs.readFileSync(file), this.key, aad);
  }

  async loadSplit() {
    let core;
    try {
      core = this.read('core');
    } catch (e) {
      // Falscher Schlüssel oder beschädigte Datei? Wenn andere Dateien lesbar sind, ist nur core.sbx kaputt.
      if (!this.anyEntityReadable()) throw Object.assign(new Error('Die Daten lassen sich mit diesem Schlüssel nicht öffnen.'), { code: 'KEY' });
      core = await this.recoverFromBackup('core');
      if (!core) throw new Error('Die Hauptdatei ist beschädigt und es gibt keine lesbare Sicherung.');
      this.quarantine(this.coreFile);
      this.warnings.push('Die Hauptdatei war beschädigt und wurde aus der letzten Sicherung wiederhergestellt.');
    }
    const data = { ...core, projects: {}, notes: {} };
    for (const [kind, target] of [['p', data.projects], ['n', data.notes]]) {
      let files = [];
      try { files = fs.readdirSync(path.join(this.dir, kind)); } catch { /* noch keine */ }
      for (const f of files) {
        if (!f.endsWith('.sbx')) continue;
        const id = f.slice(0, -4);
        if (!ID_RE.test(id)) continue;
        const k = `${kind}:${id}`;
        try {
          target[id] = this.read(k);
        } catch {
          const restored = await this.recoverFromBackup(k);
          this.quarantine(path.join(this.dir, kind, f));
          if (restored) {
            target[id] = restored;
            this.dirty.add(k);
            this.warnings.push(`${kind === 'p' ? 'Projekt' : 'Notiz'} «${restored.title || id}» war beschädigt und wurde aus der Sicherung wiederhergestellt.`);
          } else {
            this.warnings.push(`Eine ${kind === 'p' ? 'Projekt' : 'Notiz'}datei war beschädigt und wurde in den Ordner «beschaedigt» verschoben.`);
          }
        }
      }
    }
    this.data = data;
    // Abgebrochener Speichervorgang? Dann aus dem Journal vollständig nachholen.
    if (fs.existsSync(this.journalFile)) {
      try {
        const j = decryptJson(fs.readFileSync(this.journalFile), this.key, 'journal');
        for (const e of j.entries || []) {
          if (e.k === 'core') Object.assign(data, e.v, { projects: data.projects, notes: data.notes });
          else if (/^[pn]:/.test(e.k) && ID_RE.test(e.k.slice(2))) {
            const target = e.k[0] === 'p' ? data.projects : data.notes;
            if (e.v === null) delete target[e.k.slice(2)]; else target[e.k.slice(2)] = e.v;
          }
          this.dirty.add(e.k);
        }
        this.flush();
      } catch {
        // Unvollständiges Journal: Der Speichervorgang hatte noch nichts verändert.
      }
      fs.rmSync(this.journalFile, { force: true });
    }
    for (const k of this.allKeys()) if (!this.dirty.has(k)) this.hashes.set(k, sha(JSON.stringify(this.entity(k))));
    if (this.dirty.size) this.flush();
    return data;
  }

  anyEntityReadable() {
    for (const kind of ['p', 'n']) {
      let files = [];
      try { files = fs.readdirSync(path.join(this.dir, kind)); } catch { continue; }
      for (const f of files.slice(0, 5)) {
        if (!f.endsWith('.sbx')) continue;
        try { this.read(`${kind}:${f.slice(0, -4)}`); return true; } catch { /* weiter */ }
      }
    }
    return false;
  }

  quarantine(file) {
    try {
      const dir = path.join(this.dir, 'beschaedigt');
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(file, path.join(dir, `${Date.now()}-${path.basename(file)}`));
    } catch { /* egal */ }
  }

  async recoverFromBackup(k) {
    for (const file of this.listBackups()) {
      try {
        const { data } = await readBundle(file, { key: this.key });
        if (k === 'core') return coreOf(data);
        const v = (k[0] === 'p' ? data.projects : data.notes)[k.slice(2)];
        if (v) return v;
      } catch { /* nächste Sicherung */ }
    }
    return null;
  }

  allKeys() {
    return ['core', ...Object.keys(this.data.projects).map((id) => `p:${id}`), ...Object.keys(this.data.notes).map((id) => `n:${id}`)];
  }

  // --------------------------------------------------------- Speichern --
  markProject(id) { this.dirty.add(`p:${id}`); this.schedule(); }
  markNote(id) { this.dirty.add(`n:${id}`); this.schedule(); }
  markCore() { this.dirty.add('core'); this.schedule(); }

  /** Nach einer Änderung im Modell: betroffene Dateien vormerken. */
  markAffected(aff) {
    for (const id of aff.projects || []) this.dirty.add(`p:${id}`);
    for (const id of aff.notes || []) this.dirty.add(`n:${id}`);
    // Der Kern ist klein – er wird über die Prüfsumme nur bei echten Änderungen geschrieben.
    this.dirty.add('core');
    this.schedule();
  }

  schedule(delay = 400) {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      // Ein Fehler beim Schreiben darf den Hauptprozess nicht beenden: die betroffenen Dateien bleiben vorgemerkt
      // und werden beim nächsten Speichern (spätestens beim Abgleich alle 10 Minuten bzw. beim Beenden) nachgeholt.
      try { this.flush(); } catch (e) { this.lastError = e; console.error('Speichern:', e.message); }
    }, delay);
  }

  writeAll() {
    for (const k of this.allKeys()) this.dirty.add(k);
    this.hashes.clear();
    this.flush();
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.dirty.size || !this.data) return 0;
    const entries = [];
    for (const k of this.dirty) {
      const v = this.entity(k);
      const json = v === null ? null : JSON.stringify(v);
      const h = json === null ? null : sha(json);
      if (h !== null && this.hashes.get(k) === h) continue;
      if (h === null && !this.hashes.has(k) && !fs.existsSync(this.fileFor(k).file)) continue;
      entries.push({ k, v, h });
    }
    this.dirty.clear();
    if (!entries.length) return 0;
    // Kern immer zuletzt: Neue Projekte/Notizen liegen schon auf der Platte, bevor er auf sie verweist.
    entries.sort((a, b) => (a.k === 'core') - (b.k === 'core'));
    // Liegt noch ein Journal eines abgebrochenen Speicherns (Fehler beim Schreiben) da, wird es jetzt ersetzt und danach
    // entfernt – sonst holte der nächste Start alte Stände daraus nach.
    const multi = entries.length > 1 || this.journalLeft;
    let done = 0;
    try {
      if (multi) {
        writeJson(this.journalFile, { at: Date.now(), entries: entries.map(({ k, v }) => ({ k, v })) }, this.key, 'journal');
        this.journalLeft = true;
      }
      for (const e of entries) {
        const { file, aad } = this.fileFor(e.k);
        if (e.v === null) {
          fs.rmSync(file, { force: true });
          this.hashes.delete(e.k);
        } else {
          writeJson(file, e.v, this.key, aad);
          this.hashes.set(e.k, e.h);
        }
        done++;
      }
    } catch (err) {
      // Nicht Geschriebenes bleibt vorgemerkt (ein liegengebliebenes Journal holt der nächste Start nach).
      for (const e of entries.slice(done)) this.dirty.add(e.k);
      throw err;
    }
    if (multi) {
      fs.rmSync(this.journalFile, { force: true });
      this.journalLeft = false;
    }
    this.backupDaily();
    return entries.length;
  }

  /** Sicherheitsnetz: alles vergleichen und Abweichungen schreiben (z. B. beim Beenden). */
  verifyAll() {
    if (!this.data) return 0;
    for (const k of this.allKeys()) {
      if (this.hashes.get(k) !== sha(JSON.stringify(this.entity(k)))) this.dirty.add(k);
    }
    // Gelöschte Einträge, deren Dateien noch existieren
    for (const k of [...this.hashes.keys()]) if (this.entity(k) === null) this.dirty.add(k);
    return this.flush();
  }

  /** Ersetzt den gesamten Stand (Wiederherstellung). */
  replaceAll(data) {
    const old = this.data;
    this.data = data;
    for (const id of Object.keys(old ? old.projects : {})) if (!data.projects[id]) this.dirty.add(`p:${id}`);
    for (const id of Object.keys(old ? old.notes : {})) if (!data.notes[id]) this.dirty.add(`n:${id}`);
    for (const k of this.allKeys()) this.dirty.add(k);
    this.hashes.clear();
    // Dateien gelöschter Einträge entfernen
    for (const kind of ['p', 'n']) {
      let files = [];
      try { files = fs.readdirSync(path.join(this.dir, kind)); } catch { continue; }
      for (const f of files) {
        const id = f.slice(0, -4);
        if (f.endsWith('.sbx') && !(kind === 'p' ? data.projects : data.notes)[id]) this.dirty.add(`${kind}:${id}`);
      }
    }
    this.flush();
  }

  // --------------------------------------------------------- Sicherung --
  listBackups() {
    let files = [];
    try { files = fs.readdirSync(this.backupDir); } catch { return []; }
    return files.filter((f) => /^planwerk-\d{4}-\d{2}-\d{2}\.sbk$/.test(f)).sort().reverse().map((f) => path.join(this.backupDir, f));
  }

  backupDaily(force = false) {
    if (!this.data) return null;
    const day = new Date().toISOString().slice(0, 10);
    if (!force && this.lastBackupDay === day) return null;
    const target = path.join(this.backupDir, `planwerk-${day}.sbk`);
    try {
      if (!force && fs.existsSync(target)) { this.lastBackupDay = day; return null; }
      writeAtomic(target, writeBundle(this.data, { key: this.key, recovery: this.recoveryWrap() }), (b) => checkBundle(b, this.key));
      this.lastBackupDay = day;
      this.pruneBackups();
      return target;
    } catch {
      return null; // Sicherung ist «best effort» – das Speichern selbst ist davon unabhängig
    }
  }

  pruneBackups() {
    const keep = (re) => {
      let files = [];
      try { files = fs.readdirSync(this.backupDir); } catch { return; }
      const list = files.filter((f) => re.test(f)).sort();
      while (list.length > this.keepBackups) fs.rmSync(path.join(this.backupDir, list.shift()), { force: true });
    };
    keep(/^planwerk-\d{4}-\d{2}-\d{2}\.sbk$/);
    keep(/^workspace-\d{4}-\d{2}-\d{2}\.sbx$/); // alte Sicherungen aus 1.0.x
  }
}

// ---------------------------------------------------------------- Bündel --
/**
 * Ganzer Stand in einer Datei (tägliche Sicherung):
 *   "PLWS" | 0x01 | Kopf-Länge (4) | Kopf (JSON, offen) | IV | TAG | Inhalt
 * Der Kopf enthält die mit dem Wiederherstellungsschlüssel eingepackte Kopie
 * des Datenschlüssels – damit lässt sich jede Sicherung auch auf einem neuen
 * PC öffnen. Der Kopf ist über die AAD an den Inhalt gebunden.
 * Schreiben und Lesen: Tresor-Kern (planwerkBundleWrite/-Header/-Read).
 */
function writeBundle(data, { key, recovery = null }) {
  return V.planwerkBundleWrite(data, { key, recovery });
}

function readBundleHeader(buf) {
  return V.planwerkBundleHeader(buf);
}

/**
 * Gegenprobe nach dem Schreiben einer Sicherung (synchron): Kopf lesbar und Inhalt mit dem
 * Datenschlüssel entschlüsselbar. AAD wie im Kern: «planwerk:bundle:» + SHA-256(Kopf).
 */
function checkBundle(buf, key) {
  const { headerBytes, rest } = V.planwerkBundleHeader(buf);
  const aad = Buffer.concat([Buffer.from('planwerk:bundle:'), crypto.createHash('sha256').update(headerBytes).digest()]);
  V.openJson(key, rest, { aad, what: 'Sicherung' });
}

/**
 * Liest ein Bündel – entweder mit dem Datenschlüssel (key) oder über eine
 * Funktion, die aus dem Kopf (recovery) den Schlüssel gewinnt (darf async sein).
 * @returns {Promise<{ header: object, data: object, key: Buffer }>}
 */
async function readBundle(fileOrBuf, { key = null, unlock = null }) {
  const buf = Buffer.isBuffer(fileOrBuf) ? fileOrBuf : fs.readFileSync(fileOrBuf);
  return V.planwerkBundleRead(buf, { key, unlock });
}

/** Liest den Arbeitsbereich aus einem fremden Datenordner (z. B. alter PC) mit bekanntem Schlüssel. */
function readFolder(dir, key) {
  const st = new WorkspaceStorage({ dir, key });
  if (fs.existsSync(st.coreFile)) {
    // Nur lesen: nichts im fremden Ordner verändern
    const core = st.read('core');
    const data = { ...core, projects: {}, notes: {} };
    for (const [kind, target] of [['p', data.projects], ['n', data.notes]]) {
      let files = [];
      try { files = fs.readdirSync(path.join(dir, kind)); } catch { /* keine */ }
      for (const f of files) {
        if (!f.endsWith('.sbx') || !ID_RE.test(f.slice(0, -4))) continue;
        try { target[f.slice(0, -4)] = st.read(`${kind}:${f.slice(0, -4)}`); } catch { /* beschädigt → überspringen */ }
      }
    }
    if (fs.existsSync(st.journalFile)) {
      try {
        const j = decryptJson(fs.readFileSync(st.journalFile), key, 'journal');
        for (const e of j.entries || []) {
          if (e.k === 'core') Object.assign(data, e.v, { projects: data.projects, notes: data.notes });
          else if (/^[pn]:/.test(e.k)) { const t = e.k[0] === 'p' ? data.projects : data.notes; if (e.v === null) delete t[e.k.slice(2)]; else t[e.k.slice(2)] = e.v; }
        }
      } catch { /* unvollständig */ }
    }
    return data;
  }
  if (fs.existsSync(st.legacyFile)) return decryptJson(fs.readFileSync(st.legacyFile), key, 'workspace');
  throw new Error('In diesem Ordner liegen keine Planwerk-Daten.');
}

module.exports = { WorkspaceStorage, writeBundle, readBundle, readBundleHeader, checkBundle, readFolder, coreOf };
