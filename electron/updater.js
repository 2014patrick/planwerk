'use strict';
/**
 * Automatische Updates über GitHub Releases – portable .exe und Installer.
 *
 * Ablauf:
 *  1. Neuestes Release über die GitHub-API abfragen (config.UPDATE_REPO, ab 1.2.0
 *     das öffentliche Repo «planwerk-releases»)
 *  2. latest.json laden und die Ed25519-Signatur prüfen (öffentlicher Schlüssel
 *     ist fest in der App eingebaut). Nur höhere Versionen werden akzeptiert.
 *  3. Datei herunterladen, Grösse + SHA-512 gegen das signierte Manifest prüfen
 *     und dem gemeinsamen Update-Kern übergeben (vendor/sphere-core, core.stage).
 *  4. Einspielen beim Beenden, beim nächsten Start oder per Klick – über den Kern,
 *     ohne PowerShell und ohne Skripte:
 *       installiert: das geprüfte Setup wird direkt gestartet («--updated /S»).
 *         Es beendet Planwerk, ersetzt die Programmdateien, behält die Daten.
 *       portabel: Planwerk startet sich selbst ein zweites Mal als unsichtbaren
 *         Helfer. Er wartet, bis Planwerk beendet ist, prüft die neue .exe
 *         nochmals, tauscht sie aus (die alte bleibt versteckt als Sicherung)
 *         und stellt bei einem Fehler die alte wieder her.
 *  5. Beim nächsten Start: Hat es geklappt? Das wird einmal gemeldet. Schlägt
 *     das Einspielen 3× fehl, wird diese Version nicht mehr automatisch
 *     eingespielt (Hinweis in den Einstellungen) – ohne erneuten Download.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { verifyManifest, compareVersions } = require('./update-manifest');

const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'api.github.com'];
const MAX_ATTEMPTS = 3;

/** SHA-512 einer Datei (als Buffer), ohne den Hauptprozess zu blockieren. */
function sha512File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512');
    fs.createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest()));
  });
}

const sameHash = (a, b64) => {
  const b = Buffer.from(String(b64 || ''), 'base64');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Aufräum-Regeln für den Kern (core.cleanupDownloads beim Start). Gelöscht werden nur genau diese Namen:
 *  - geladene Updates, die nicht neuer sind als die laufende Version, und halbe Downloads (.part)
 *  - Skripte und Angaben des PowerShell-Updaters bis 1.1.0 (nach 10 Minuten)
 *  - Reste des PowerShell-Updaters bis 1.1.0 neben dem Programm (nach 1 Stunde):
 *    portabel «Planwerk.exe.old», installiert der Ordner «planwerk.update-sicherung»
 */
function cleanupRules({ workDir, variant, exePath }) {
  const rules = [
    { dir: workDir, match: /^Planwerk-(?:Setup-)?(?<version>\d+\.\d+\.\d+)\.exe(?:\.(?<partial>part))?$/ },
    { dir: workDir, match: /^(?:apply-update|start-update)\.(?:ps1|json)$/, minAgeMs: 10 * 60 * 1000 },
  ];
  if (variant === 'portable' && exePath) {
    rules.push({ dir: path.dirname(exePath), match: new RegExp(`^${escapeRe(path.basename(exePath))}\\.old$`, 'i'), minAgeMs: 60 * 60 * 1000 });
  }
  if (variant === 'installed' && exePath) {
    const dir = path.dirname(exePath);
    rules.push({ dir: path.dirname(dir), match: new RegExp(`^${escapeRe(path.basename(dir))}\\.update-sicherung$`, 'i'), minAgeMs: 60 * 60 * 1000 });
  }
  return rules;
}

class Updater extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.repo                 GitHub-Repo mit den Releases (owner/name)
   * @param {'portable'|'installed'|'dev'} o.variant
   * @param {string} o.workDir              Download-Ordner
   * @param {string} [o.stateFile]          merkt sich fertige Downloads und Installationsversuche
   * @param {object} [o.core]               gemeinsamer Update-Kern (createUpdateCore) – ohne ihn nur Hinweise
   */
  constructor({ repo, currentVersion, publicKeyPem, workDir, fetchImpl, variant = 'dev', stateFile = null, core = null, logFile = null }) {
    super();
    this.repo = repo;
    this.currentVersion = currentVersion;
    this.publicKeyPem = publicKeyPem;
    this.workDir = workDir;
    this.variant = variant;
    this.fetch = fetchImpl;
    this.core = core;
    this.stateFile = stateFile || path.join(workDir, 'update-state.json');
    this.logFile = logFile || (core ? core.paths().logFile : path.join(os.tmpdir(), 'planwerk-update.log'));
    const canInstall = !!core && core.supported() && (variant === 'portable' || variant === 'installed');
    this.state = {
      status: 'idle', current: currentVersion, version: null, notes: '', progress: 0, error: null, checkedAt: null,
      canInstall, variant, releaseUrl: `https://github.com/${repo}/releases/latest`, installed: null, failed: null, lastResult: null,
    };
    this.readyFile = null;
    this.busy = false;
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
  }

  // ------------------------------------------------------ Zustand merken --
  load() {
    try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch { return {}; }
  }
  save(s) {
    try { fs.mkdirSync(path.dirname(this.stateFile), { recursive: true }); fs.writeFileSync(this.stateFile, JSON.stringify(s, null, 2)); } catch { /* egal */ }
  }

  /**
   * Beim Start (vor dem ersten Fenster): Hat das letzte Einspielen geklappt?
   * @param {object|null} last  Ergebnis von core.evaluateLastUpdate() (Status-Datei des Kerns) oder null
   */
  restore(last = null) {
    const s = this.load();
    let changed = false;
    if (s.pending) {
      const p = s.pending;
      if (compareVersions(this.currentVersion, p.version) >= 0) {
        const from = p.from || null;
        this.set({ installed: { version: this.currentVersion, from, at: Date.now() }, lastResult: { ok: true, version: this.currentVersion, from } });
        delete s.ready;
        delete s.failed;
      } else {
        // Einspielen hat nicht geklappt – die bisherige Version läuft noch
        const error = (last && !last.ok && last.version === p.version && last.error) || null;
        const attempts = (s.failed && s.failed.version === p.version ? s.failed.attempts : 0) + 1;
        s.failed = { version: p.version, attempts, at: Date.now(), error, log: this.readLog() };
        this.set({ lastResult: { ok: false, version: p.version, from: this.currentVersion, error, attempts, blocked: attempts >= MAX_ATTEMPTS } });
      }
      delete s.pending;
      changed = true;
    } else if (last) {
      // Nur die Status-Datei des Kerns (z. B. der Start des Einspielens scheiterte schon beim Beenden –
      // dieser Versuch ist bereits gezählt).
      const f = s.failed && s.failed.version === last.version ? s.failed : null;
      this.set({
        lastResult: last.ok
          ? { ok: true, version: this.currentVersion, from: last.from || null }
          : { ok: false, version: last.version, from: this.currentVersion, error: last.error || (f && f.error) || null, attempts: f ? f.attempts : null, blocked: !!f && f.attempts >= MAX_ATTEMPTS },
      });
    }
    if (s.failed) this.set({ failed: { version: s.failed.version, attempts: s.failed.attempts, error: s.failed.error || null, log: s.failed.log || '', blocked: s.failed.attempts >= MAX_ATTEMPTS } });
    if (changed) this.save(s);
    return this.state;
  }

  /**
   * Beim Start: Ein früher geladenes und geprüftes Update wieder bereitlegen –
   * ohne neuen Download. Die Datei wird dafür nochmals gegen das signierte
   * Manifest (Grösse + SHA-512) geprüft.
   */
  async prepare() {
    const s = this.load();
    const r = s.ready;
    if (!r || !r.file) return this.state;
    let ok = false;
    try {
      if (this.state.canInstall && r.variant === this.variant && compareVersions(r.version, this.currentVersion) > 0) {
        const st = await fsp.stat(r.file);
        ok = st.isFile() && st.size === r.size && sameHash(await sha512File(r.file), r.sha512);
      }
    } catch { ok = false; }
    if (!ok) {
      const now = this.load();
      delete now.ready;
      this.save(now);
      return this.state;
    }
    try {
      await this.core.stage({ file: r.file, version: r.version, size: r.size });
    } catch (e) {
      const now = this.load();
      delete now.ready;
      this.save(now);
      this.set({ status: 'error', error: e.message || String(e) });
      return this.state;
    }
    this.readyFile = r.file;
    this.set({ status: 'ready', version: r.version, notes: r.notes || '', progress: 100, error: null });
    return this.state;
  }

  readLog() {
    try {
      const log = fs.readFileSync(this.logFile, 'utf8');
      return log.split(/\r?\n/).filter(Boolean).slice(-8).join('\n').slice(-2000);
    } catch { return ''; }
  }

  /** Darf automatisch eingespielt werden? (nicht nach 3 Fehlschlägen derselben Version) */
  autoInstallAllowed() {
    const f = this.state.failed;
    return !(f && f.blocked && f.version === this.state.version);
  }

  /** Meldung nach einem Update wurde gelesen. */
  dismissResult() {
    this.set({ lastResult: null });
    return this.state;
  }

  async getJson(url) {
    const res = await this.fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Planwerk-Updater' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub antwortet mit ${res.status}`);
    return res.json();
  }

  checkHost(url) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.includes(u.hostname)) throw new Error('Unerwartete Download-Adresse');
  }

  async check({ autoDownload = true } = {}) {
    if (this.busy) return this.state;
    if (this.state.status === 'ready' || this.state.status === 'installing') return this.state;
    this.busy = true;
    this.set({ status: 'checking', error: null });
    try {
      const rel = await this.getJson(`https://api.github.com/repos/${this.repo}/releases/latest`);
      if (!rel || !Array.isArray(rel.assets)) {
        this.set({ status: 'uptodate', checkedAt: Date.now() });
        return this.state;
      }
      const manifestAsset = rel.assets.find((a) => a.name === 'latest.json');
      if (!manifestAsset) throw new Error('Release ohne latest.json');
      this.checkHost(manifestAsset.browser_download_url);
      const mRes = await this.fetch(manifestAsset.browser_download_url, { headers: { 'User-Agent': 'Planwerk-Updater' } });
      if (!mRes.ok) throw new Error('Manifest nicht ladbar');
      const text = await mRes.text();
      if (text.length > 64 * 1024) throw new Error('Manifest zu gross');
      const manifest = JSON.parse(text);
      if (!verifyManifest(manifest, this.publicKeyPem, { requireSetup: this.variant === 'installed' })) throw new Error('Signatur des Updates ist ungültig – Update verworfen.');
      if (compareVersions(manifest.version, this.currentVersion) <= 0) {
        this.set({ status: 'uptodate', checkedAt: Date.now(), version: manifest.version });
        return this.state;
      }
      this.set({ status: 'available', version: manifest.version, notes: String(manifest.notes || '').slice(0, 4000), checkedAt: Date.now() });
      if (!this.state.canInstall) {
        // Entwicklungs-/entpackte Version: nur Hinweis, kein Selbst-Update.
        this.set({ status: 'manual' });
        return this.state;
      }
      if (autoDownload) {
        const setup = this.variant === 'installed';
        const name = setup ? manifest.setupFile : manifest.file;
        const asset = rel.assets.find((a) => a.name === name);
        if (!asset) throw new Error('Update-Datei fehlt im Release');
        await this.download(asset.browser_download_url, {
          version: manifest.version, name,
          size: setup ? manifest.setupSize : manifest.size,
          sha512: setup ? manifest.setupSha512 : manifest.sha512,
          notes: String(manifest.notes || '').slice(0, 4000),
        });
      }
    } catch (e) {
      this.set({ status: 'error', error: e.message || String(e), checkedAt: Date.now() });
    } finally {
      this.busy = false;
    }
    return this.state;
  }

  async download(url, info) {
    this.checkHost(url);
    fs.mkdirSync(this.workDir, { recursive: true });
    const target = path.join(this.workDir, `${this.variant === 'installed' ? 'Planwerk-Setup' : 'Planwerk'}-${info.version}.exe`);
    const partial = target + '.part';
    this.set({ status: 'downloading', progress: 0 });
    const res = await this.fetch(url, { headers: { 'User-Agent': 'Planwerk-Updater' } });
    if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (${res.status})`);
    if (res.url) this.checkHost(res.url);
    const hash = crypto.createHash('sha512');
    const out = fs.createWriteStream(partial, { mode: 0o600 });
    let received = 0;
    let lastEmit = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > info.size) throw new Error('Update-Datei grösser als angekündigt');
        hash.update(value);
        if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
        if (Date.now() - lastEmit > 250) {
          lastEmit = Date.now();
          this.set({ progress: Math.round((received / info.size) * 100) });
        }
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    } catch (e) {
      out.destroy();
      fs.rmSync(partial, { force: true });
      throw e;
    }
    if (received !== info.size || !sameHash(hash.digest(), info.sha512)) {
      fs.rmSync(partial, { force: true });
      throw new Error('Prüfsumme des Updates stimmt nicht – Update verworfen.');
    }
    fs.rmSync(target, { force: true });
    fs.renameSync(partial, target);
    // Dem Kern übergeben: er prüft Grösse und Datei nochmals und merkt sich die SHA-256 für den Tausch.
    await this.core.stage({ file: target, version: info.version, size: info.size });
    this.readyFile = target;
    const s = this.load();
    s.ready = { version: info.version, file: target, size: info.size, sha512: info.sha512, notes: info.notes, variant: this.variant, at: Date.now() };
    this.save(s);
    this.set({ status: 'ready', progress: 100 });
  }

  /** Nur für den Windows-Test im Build-Server: das vom Kern bereitgelegte Update übernehmen. */
  adoptStaged() {
    const p = this.core && this.core.pending();
    if (!p || !this.state.canInstall) return false;
    this.readyFile = p.file;
    this.set({ status: 'ready', version: p.version, progress: 100, error: null });
    return true;
  }

  /**
   * Spielt das bereitliegende Update über den Kern ein. Aufrufen beim Beenden,
   * NACHDEM alle Daten gespeichert sind (danach die App sofort beenden).
   * Gibt { started } zurück; scheitert schon der Start, zählt das als Versuch
   * und Planwerk bleibt auf der bisherigen Version.
   */
  async install({ relaunch = false, relaunchArgs = [] } = {}) {
    if (!this.state.canInstall || !this.core || !this.core.hasPending() || this.state.status !== 'ready') {
      return { started: false, error: 'Kein Update bereit' };
    }
    const version = this.state.version;
    const s = this.load();
    s.pending = { version, from: this.currentVersion, at: Date.now(), variant: this.variant };
    this.save(s);
    this.set({ status: 'installing', error: null });
    let r;
    try {
      r = await this.core.startInstall({ relaunch, relaunchArgs });
    } catch (e) {
      r = { started: false, error: e.message || String(e) };
    }
    if (r && r.started) return { started: true, mode: r.mode };
    const error = (r && r.error) || 'keine Rückmeldung';
    const back = this.load();
    delete back.pending;
    const attempts = (back.failed && back.failed.version === version ? back.failed.attempts : 0) + 1;
    back.failed = { version, attempts, at: Date.now(), error, log: this.readLog() };
    this.save(back);
    this.set({
      status: this.core.hasPending() ? 'ready' : 'idle',
      error: `Update konnte nicht gestartet werden (${String(error).slice(0, 200)}).`,
      failed: { version, attempts, error, log: back.failed.log, blocked: attempts >= MAX_ATTEMPTS },
    });
    return { started: false, error };
  }
}

module.exports = { Updater, cleanupRules, sha512File, MAX_ATTEMPTS };
