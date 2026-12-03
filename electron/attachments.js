'use strict';
/**
 * Anhänge sicher öffnen und speichern.
 *  - Ausführbare Dateien (Programme, Skripte, Verknüpfungen …) werden nie
 *    direkt geöffnet, nur nach Warnung gespeichert.
 *  - Dateien von anderen Personen erhalten die Windows-Markierung «aus dem
 *    Internet» (Mark of the Web): Office öffnet sie in der geschützten Ansicht,
 *    SmartScreen prüft Programme.
 *  - Temporäre Kopien liegen in einem eigenen Ordner und werden beim nächsten
 *    Start gelöscht.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DANGEROUS = new Set([
  '.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.ps1xml', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh',
  '.msi', '.msp', '.mst', '.scr', '.pif', '.lnk', '.hta', '.cpl', '.jar', '.reg', '.dll', '.sys', '.appref-ms',
  '.application', '.gadget', '.msc', '.scf', '.url', '.iso', '.img', '.vhd', '.vhdx', '.inf', '.chm', '.website',
  '.settingcontent-ms', '.xll', '.library-ms', '.search-ms', '.searchconnector-ms', '.diagcab', '.msix', '.appx',
  '.appxbundle', '.msixbundle', '.ws', '.sct', '.wsc', '.ade', '.adp', '.mde', '.mda', '.mdb', '.accde', '.slk', '.iqy',
]);
const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function safeName(name) {
  const n = String(name || 'Datei').replace(BIDI, '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').replace(/^[.\s]+/, '').trim();
  return (n || 'Datei').slice(0, 180);
}

function isDangerous(name) {
  const n = safeName(name).toLowerCase();
  // auch «rechnung.pdf.exe» und angehängte Punkte/Leerzeichen
  return DANGEROUS.has(path.extname(n.replace(/[.\s]+$/, '')));
}

function markFromInternet(file) {
  if (process.platform !== 'win32') return;
  try { fs.writeFileSync(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch { /* z. B. FAT32/USB-Stick */ }
}

const TEMP_ROOT = path.join(os.tmpdir(), 'Planwerk-Anhaenge');

/** Legt eine temporäre Kopie zum Öffnen an. */
function writeTemp(data, name, { foreign }) {
  const dir = path.join(TEMP_ROOT, crypto.randomBytes(6).toString('hex'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safeName(name));
  fs.writeFileSync(file, data, { mode: 0o600 });
  if (foreign) markFromInternet(file);
  return file;
}

function cleanupTemp(maxAgeMs = 12 * 60 * 60 * 1000) {
  let dirs = [];
  try { dirs = fs.readdirSync(TEMP_ROOT); } catch { return; }
  const now = Date.now();
  for (const d of dirs) {
    const full = path.join(TEMP_ROOT, d);
    try { if (now - fs.statSync(full).mtimeMs > maxAgeMs) fs.rmSync(full, { recursive: true, force: true }); } catch { /* in Gebrauch */ }
  }
}

module.exports = { safeName, isDangerous, markFromInternet, writeTemp, cleanupTemp };
