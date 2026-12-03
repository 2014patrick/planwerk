'use strict';
/**
 * Automatische Updates über GitHub Releases – portable .exe und Installer.
 *
 * Ablauf:
 *  1. Neuestes Release über die GitHub-API abfragen
 *  2. latest.json laden und die Ed25519-Signatur prüfen (öffentlicher Schlüssel
 *     ist fest in der App eingebaut). Nur höhere Versionen werden akzeptiert.
 *  3. Datei herunterladen, Grösse + SHA-512 gegen das signierte Manifest prüfen
 *  4. Installieren: beim Beenden, beim nächsten Start oder per Klick.
 *     Portabel: .exe austauschen (alte bleibt bis zum Erfolg als Sicherung).
 *     Installiert: Installer still ausführen, Programmordner vorher sichern
 *     und bei einem Fehler zurückkopieren.
 *  5. Beim nächsten Start wird geprüft, ob die neue Version wirklich läuft.
 *     Schlägt die Installation 3× fehl, wird nicht mehr automatisch installiert
 *     und Planwerk zeigt einen Hinweis (statt jedes Mal neu herunterzuladen).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const { verifyManifest, compareVersions } = require('./update-manifest');

const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'api.github.com'];
const MAX_ATTEMPTS = 3;

function sha512File(file) {
  const h = crypto.createHash('sha512');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest();
}

class Updater extends EventEmitter {
  /**
   * @param {object} o
   * @param {'portable'|'installed'|'dev'} o.variant
   * @param {string|null} o.exePath   portable: die .exe; installiert: Planwerk.exe im Programmordner
   * @param {string} o.workDir        Download-Ordner
   * @param {string} [o.stateFile]    merkt sich fertige Downloads und Installationsversuche
   */
  constructor({ repo, currentVersion, publicKeyPem, workDir, exePath, fetchImpl, variant = exePath ? 'portable' : 'dev', stateFile = null, platform = process.platform, spawnSyncImpl = spawnSync }) {
    super();
    this.platform = platform;
    this.spawnSync = spawnSyncImpl;
    this.repo = repo;
    this.currentVersion = currentVersion;
    this.publicKeyPem = publicKeyPem;
    this.workDir = workDir;
    this.exePath = exePath;
    this.variant = variant;
    this.fetch = fetchImpl;
    this.stateFile = stateFile || path.join(workDir, 'update-state.json');
    const canInstall = !!exePath && (variant === 'portable' || variant === 'installed');
    this.state = { status: 'idle', current: currentVersion, version: null, notes: '', progress: 0, error: null, checkedAt: null, canInstall, variant, releaseUrl: `https://github.com/${repo}/releases/latest`, installed: null, failed: null };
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
   * Beim Start: War die letzte Installation erfolgreich? Liegt ein geprüftes
   * Update schon bereit (kein erneuter Download)?
   */
  restore() {
    const s = this.load();
    let changed = false;
    if (s.pending) {
      if (compareVersions(this.currentVersion, s.pending.version) >= 0) {
        this.set({ installed: { version: this.currentVersion, from: s.pending.from, at: Date.now() } });
        delete s.pending;
        delete s.ready;
        delete s.failed;
        changed = true;
      } else {
        // Installation hat nicht geklappt
        const attempts = (s.failed && s.failed.version === s.pending.version ? s.failed.attempts : 0) + 1;
        s.failed = { version: s.pending.version, attempts, at: Date.now(), log: this.readLog() };
        delete s.pending;
        changed = true;
      }
    }
    if (s.ready && s.ready.file && compareVersions(s.ready.version, this.currentVersion) > 0 && s.ready.variant === this.variant) {
      try {
        const st = fs.statSync(s.ready.file);
        if (st.size === s.ready.size && crypto.timingSafeEqual(sha512File(s.ready.file), Buffer.from(s.ready.sha512, 'base64'))) {
          this.readyFile = s.ready.file;
          this.set({ status: 'ready', version: s.ready.version, notes: s.ready.notes || '', progress: 100 });
        } else { delete s.ready; changed = true; }
      } catch { delete s.ready; changed = true; }
    } else if (s.ready) { delete s.ready; changed = true; }
    if (s.failed) this.set({ failed: { version: s.failed.version, attempts: s.failed.attempts, log: s.failed.log || '', blocked: s.failed.attempts >= MAX_ATTEMPTS } });
    if (changed) this.save(s);
    return this.state;
  }

  readLog() {
    try {
      const log = fs.readFileSync(path.join(require('os').tmpdir(), 'planwerk-update.log'), 'utf8');
      return log.split(/\r?\n/).filter(Boolean).slice(-8).join('\n').slice(-2000);
    } catch { return ''; }
  }

  /** Darf automatisch installiert werden? (nicht nach 3 Fehlschlägen derselben Version) */
  autoInstallAllowed() {
    const f = this.state.failed;
    return !(f && f.blocked && f.version === this.state.version);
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
    const digest = hash.digest();
    if (received !== info.size || !crypto.timingSafeEqual(digest, Buffer.from(info.sha512, 'base64'))) {
      fs.rmSync(partial, { force: true });
      throw new Error('Prüfsumme des Updates stimmt nicht – Update verworfen.');
    }
    fs.renameSync(partial, target);
    this.readyFile = target;
    const s = this.load();
    s.ready = { version: info.version, file: target, size: info.size, sha512: info.sha512, notes: info.notes, variant: this.variant, at: Date.now() };
    this.save(s);
    this.set({ status: 'ready', progress: 100 });
  }

  /**
   * Startet die Installation und gibt true zurück, wenn die App jetzt beendet
   * werden soll. Das Update-Skript wartet, bis die App beendet ist.
   *
   * Warum über ein Startskript: Ein direkt gestarteter Prozess würde mit der App
   * beendet (Node/Electron hängen ihn an ein Job-Objekt), und «detached»
   * gestartet bekommt PowerShell keine Konsole und bricht sofort ab
   * (nodejs/node#51018). start-update.ps1 startet apply-update.ps1 deshalb mit
   * Start-Process als eigenständigen, unsichtbaren Prozess und meldet dessen
   * Prozess-ID. Kommt keine ID zurück, bleibt die App offen und zeigt den Fehler.
   * Die Angaben (Pfade mit Leerzeichen oder Umlauten) stehen in apply-update.json.
   */
  install({ relaunch = true } = {}) {
    if (!this.readyFile || !this.exePath || this.platform !== 'win32' || !this.state.canInstall) return false;
    if (!fs.existsSync(this.readyFile)) { this.readyFile = null; this.set({ status: 'idle' }); return false; }
    fs.mkdirSync(this.workDir, { recursive: true });
    const apply = path.join(this.workDir, 'apply-update.ps1');
    const launch = path.join(this.workDir, 'start-update.ps1');
    fs.writeFileSync(apply, this.variant === 'installed' ? INSTALLED_SCRIPT : PORTABLE_SCRIPT, { encoding: 'utf8' });
    fs.writeFileSync(launch, LAUNCH_SCRIPT, { encoding: 'utf8' });
    fs.writeFileSync(path.join(this.workDir, 'apply-update.json'), JSON.stringify({
      waitPid: process.pid, target: this.exePath, source: this.readyFile, version: this.state.version || '', relaunch: relaunch ? '1' : '0',
    }), { encoding: 'utf8' });
    const s = this.load();
    s.pending = { version: this.state.version, from: this.currentVersion, at: Date.now(), variant: this.variant };
    this.save(s);
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    let r;
    try {
      r = this.spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', launch],
        { windowsHide: true, timeout: 30000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { r = { error: e }; }
    const started = /PLANWERK-UPDATE-PID=(\d+)/.exec(String((r && r.stdout) || ''));
    if (!started) {
      const back = this.load();
      delete back.pending;
      this.save(back);
      const why = (r && r.error && r.error.message) || String((r && r.stderr) || '').trim().split(/\r?\n/).slice(-1)[0] || 'keine Rückmeldung';
      this.set({ status: 'ready', error: `Update konnte nicht gestartet werden (${why.slice(0, 200)}).` });
      return false;
    }
    this.set({ status: 'installing', error: null });
    return true;
  }
}

// Reines ASCII: Windows PowerShell 5.1 liest Skripte ohne BOM als ANSI.
const LOG_FN = `$log = Join-Path $env:TEMP 'planwerk-update.log'
function Log($m) { try { Add-Content -LiteralPath $log -Value ("{0:s} {1}" -f (Get-Date), $m) } catch {} }`;

// Angaben aus apply-update.json (UTF-8, Pfade mit Umlauten und Leerzeichen sicher)
const READ_PARAMS = `try {
  $cfg = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'apply-update.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $WaitPid = [int]$cfg.waitPid
  $Target = [string]$cfg.target
  $Source = [string]$cfg.source
  $Version = [string]$cfg.version
  $Relaunch = [string]$cfg.relaunch
} catch { Log "Angaben nicht lesbar: $_"; exit 1 }
if (-not $Target -or -not $Source) { Log 'Angaben unvollstaendig'; exit 1 }`;

// Startet apply-update.ps1 als eigenstaendigen, unsichtbaren Prozess und meldet die Prozess-ID.
const LAUNCH_SCRIPT = `$ErrorActionPreference = 'Stop'
${LOG_FN}
try {
  $ps = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  $script = Join-Path $PSScriptRoot 'apply-update.ps1'
  $p = Start-Process -FilePath $ps -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ('"' + $script + '"'))
  Log "Update-Skript gestartet (Prozess $($p.Id))"
  [Console]::Out.WriteLine('PLANWERK-UPDATE-PID=' + $p.Id)
} catch {
  Log "Update-Skript konnte nicht gestartet werden: $_"
  [Console]::Error.WriteLine("$_")
  exit 1
}
`;

const PORTABLE_SCRIPT = `$ErrorActionPreference = 'Stop'
${LOG_FN}
${READ_PARAMS}
try {
  Log "Update $Version (portabel): warte auf Prozess $WaitPid"
  try { Wait-Process -Id $WaitPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}
  $backup = "$Target.old"
  $moved = $false
  for ($i = 0; $i -lt 180; $i++) {
    try {
      if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force }
      Move-Item -LiteralPath $Target -Destination $backup -Force
      $moved = $true
      break
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $moved) { throw "Datei ist gesperrt: $Target" }
  try {
    Copy-Item -LiteralPath $Source -Destination $Target -Force
  } catch {
    Log "Neue Version konnte nicht abgelegt werden, stelle alte wieder her"
    Move-Item -LiteralPath $backup -Destination $Target -Force
    throw
  }
  Unblock-File -LiteralPath $Target -ErrorAction SilentlyContinue
  Log "Update installiert: $Target"
  Remove-Item -LiteralPath $Source -Force -ErrorAction SilentlyContinue
  if ($Relaunch -eq '1') { Start-Process -FilePath $Target }
  Start-Sleep -Seconds 8
  Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
} catch {
  Log "Fehler: $_"
  if ($Relaunch -eq '1' -and (Test-Path -LiteralPath $Target)) { Start-Process -FilePath $Target }
}
`;

const INSTALLED_SCRIPT = `$ErrorActionPreference = 'Stop'
${LOG_FN}
${READ_PARAMS}
$dir = Split-Path -Parent $Target
$backup = "$dir.update-sicherung"
try {
  Log "Update $Version (installiert): warte auf Prozess $WaitPid"
  try { Wait-Process -Id $WaitPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}
  Start-Sleep -Milliseconds 800
  if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }
  Copy-Item -LiteralPath $dir -Destination $backup -Recurse -Force
  Log "Programmordner gesichert"
  $p = Start-Process -FilePath $Source -ArgumentList '/S' -Wait -PassThru
  Log "Installer beendet (Code $($p.ExitCode))"
  $ok = $false
  if (Test-Path -LiteralPath $Target) {
    $v = (Get-Item -LiteralPath $Target).VersionInfo.ProductVersion
    Log "Installierte Version: $v"
    if ($Version -eq '' -or $v -like "$Version*") { $ok = $true }
  }
  if (-not $ok) { throw "Installierte Version passt nicht (erwartet $Version)" }
  Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $Source -Force -ErrorAction SilentlyContinue
  Log "Update installiert: $Target"
  if ($Relaunch -eq '1') { Start-Process -FilePath $Target }
} catch {
  Log "Fehler: $_"
  if (Test-Path -LiteralPath $backup) {
    # Dateien koennen kurz gesperrt sein (Virenscanner, Installer) - mehrmals versuchen
    $restored = $false
    for ($i = 0; $i -lt 30 -and -not $restored; $i++) {
      try {
        if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
        Move-Item -LiteralPath $backup -Destination $dir -Force
        $restored = $true
      } catch { Log "Wiederherstellen, Versuch $($i + 1): $_"; Start-Sleep -Seconds 1 }
    }
    if ($restored) { Log "Vorherige Version wiederhergestellt" }
    else { Log "Wiederherstellen fehlgeschlagen - Sicherung liegt in $backup" }
  }
  if ($Relaunch -eq '1' -and (Test-Path -LiteralPath $Target)) { Start-Process -FilePath $Target }
}
`;

module.exports = { Updater, PORTABLE_SCRIPT, INSTALLED_SCRIPT, LAUNCH_SCRIPT, sha512File };
