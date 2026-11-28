'use strict';
/**
 * Automatische Updates über GitHub Releases – für die portable .exe.
 *
 * Ablauf:
 *  1. Neuestes Release über die GitHub-API abfragen
 *  2. latest.json laden und die Ed25519-Signatur prüfen (öffentlicher Schlüssel
 *     ist fest in der App eingebaut). Nur höhere Versionen werden akzeptiert.
 *  3. .exe herunterladen, Grösse + SHA-512 gegen das signierte Manifest prüfen
 *  4. Beim Beenden (oder per Klick) die .exe austauschen und neu starten
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { verifyManifest, compareVersions } = require('./update-manifest');

const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'api.github.com'];

class Updater extends EventEmitter {
  constructor({ repo, currentVersion, publicKeyPem, workDir, exePath, fetchImpl }) {
    super();
    this.repo = repo;
    this.currentVersion = currentVersion;
    this.publicKeyPem = publicKeyPem;
    this.workDir = workDir;
    this.exePath = exePath; // nur gesetzt, wenn als portable .exe gestartet
    this.fetch = fetchImpl;
    this.state = { status: 'idle', current: currentVersion, version: null, notes: '', progress: 0, error: null, checkedAt: null, canInstall: !!exePath, releaseUrl: `https://github.com/${repo}/releases/latest` };
    this.readyFile = null;
    this.busy = false;
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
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
    if (this.state.status === 'ready') return this.state;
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
      if (!verifyManifest(manifest, this.publicKeyPem)) throw new Error('Signatur des Updates ist ungültig – Update verworfen.');
      if (compareVersions(manifest.version, this.currentVersion) <= 0) {
        this.set({ status: 'uptodate', checkedAt: Date.now(), version: manifest.version });
        return this.state;
      }
      this.set({ status: 'available', version: manifest.version, notes: String(manifest.notes || '').slice(0, 4000), checkedAt: Date.now() });
      if (!this.exePath) {
        // Entwicklungs-/entpackte Version: nur Hinweis, kein Selbst-Update.
        this.set({ status: 'manual' });
        return this.state;
      }
      if (autoDownload) {
        const exeAsset = rel.assets.find((a) => a.name === manifest.file);
        if (!exeAsset) throw new Error('Update-Datei fehlt im Release');
        await this.download(exeAsset.browser_download_url, manifest);
      }
    } catch (e) {
      this.set({ status: 'error', error: e.message || String(e), checkedAt: Date.now() });
    } finally {
      this.busy = false;
    }
    return this.state;
  }

  async download(url, manifest) {
    this.checkHost(url);
    fs.mkdirSync(this.workDir, { recursive: true });
    const target = path.join(this.workDir, `Planwerk-${manifest.version}.exe`);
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
        if (received > manifest.size) throw new Error('Update-Datei grösser als angekündigt');
        hash.update(value);
        if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
        if (Date.now() - lastEmit > 250) {
          lastEmit = Date.now();
          this.set({ progress: Math.round((received / manifest.size) * 100) });
        }
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    } catch (e) {
      out.destroy();
      fs.rmSync(partial, { force: true });
      throw e;
    }
    const digest = hash.digest();
    if (received !== manifest.size || !crypto.timingSafeEqual(digest, Buffer.from(manifest.sha512, 'base64'))) {
      fs.rmSync(partial, { force: true });
      throw new Error('Prüfsumme des Updates stimmt nicht – Update verworfen.');
    }
    fs.renameSync(partial, target);
    this.readyFile = target;
    this.set({ status: 'ready', progress: 100 });
  }

  /**
   * Startet das Austausch-Skript und gibt true zurück, wenn die App jetzt
   * beendet werden soll. Das Skript wartet, bis die App beendet ist, ersetzt
   * die .exe (mit Rückfall auf die alte Version bei Fehlern) und startet neu.
   */
  install({ relaunch = true } = {}) {
    if (!this.readyFile || !this.exePath || process.platform !== 'win32') return false;
    const script = path.join(this.workDir, 'apply-update.ps1');
    fs.writeFileSync(script, APPLY_SCRIPT, { encoding: 'utf8' });
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(ps, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', script, '-WaitPid', String(process.pid), '-Target', this.exePath, '-Source', this.readyFile,
      '-Relaunch', relaunch ? '1' : '0',
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    this.readyFile = null;
    this.set({ status: 'installing' });
    return true;
  }
}

const APPLY_SCRIPT = `param([int]$WaitPid, [string]$Target, [string]$Source, [string]$Relaunch = '1')
$ErrorActionPreference = 'Stop'
$log = Join-Path $env:TEMP 'planwerk-update.log'
function Log($m) { try { Add-Content -LiteralPath $log -Value ("{0:s} {1}" -f (Get-Date), $m) } catch {} }
try {
  Log "Update: warte auf Prozess $WaitPid"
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
    Move-Item -LiteralPath $Source -Destination $Target -Force
  } catch {
    Log "Neue Version konnte nicht abgelegt werden, stelle alte wieder her"
    Move-Item -LiteralPath $backup -Destination $Target -Force
    throw
  }
  Unblock-File -LiteralPath $Target -ErrorAction SilentlyContinue
  Log "Update installiert: $Target"
  if ($Relaunch -eq '1') { Start-Process -FilePath $Target }
  Start-Sleep -Seconds 8
  Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
} catch {
  Log "Fehler: $_"
  if ($Relaunch -eq '1' -and (Test-Path -LiteralPath $Target)) { Start-Process -FilePath $Target }
}
`;

module.exports = { Updater };
