'use strict';
// Pfade streng prüfen und die gemeinsamen Ordner des Verbunds.
//
// Jeder Pfad, der von aussen kommt (Registrierungsdatei, Registry, Link, Befehlszeile), wird hier geprüft, BEVOR
// damit irgendetwas auf der Platte geschieht. Wichtig vor allem: keine UNC-Pfade (\\server\freigabe\…) – schon ein
// fs.stat darauf lässt Windows sich beim fremden Server anmelden und verrät dabei den NTLM-Hash des Benutzers.

const os = require('node:os');
const path = require('node:path');
const fs = require('./fs.cjs');

const RESERVIERT = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$|clock\$)(\..*)?$/i;
const UNSICHTBAR = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

const nein = (grund) => ({ ok: false, grund });

/**
 * Lokaler Windows-Pfad («C:\…»). Abgelehnt: UNC und Gerätepfade (\\…), relative Pfade, «.»/«..», Datenströme
 * (a.exe:x), Platzhalter und <>|"*?, Schrägstriche, Steuer- und unsichtbare Zeichen, reservierte Namen (CON, NUL …),
 * Teile mit Punkt/Leerzeichen am Ende. ordner: ein abschliessender «\» ist erlaubt (wird entfernt).
 */
function windowsPfadPruefen(p, { endungen = null, ordner = false, maxLaenge = 1024 } = {}) {
  if (typeof p !== 'string') return nein('kein Text');
  let s = p;
  if (ordner && s.length > 3 && s.endsWith('\\')) s = s.slice(0, -1);
  if (s.length < 3 || s.length > maxLaenge) return nein('Länge');
  if (UNSICHTBAR.test(s)) return nein('Steuer- oder unsichtbare Zeichen');
  if (!/^[A-Za-z]:\\/.test(s)) return nein('kein lokaler Laufwerkspfad');
  if (s.length === 3) return ordner ? { ok: true, pfad: s } : nein('Laufwerk ohne Datei');
  const rest = s.slice(3);
  if (/[/:*?"<>|]/.test(rest)) return nein('unerlaubte Zeichen');
  for (const t of rest.split('\\')) {
    if (!t) return nein('leerer Teil');
    if (t === '.' || t === '..') return nein('«.» oder «..»');
    if (/[ .]$/.test(t) || /^ /.test(t)) return nein('Teil beginnt/endet mit Leerzeichen oder Punkt');
    if (RESERVIERT.test(t)) return nein('reservierter Name');
  }
  if (endungen && !endungen.some((e) => s.toLowerCase().endsWith(e.toLowerCase()))) return nein('Dateiendung');
  return { ok: true, pfad: s };
}

/** Absoluter POSIX-Pfad (nur Tests und Entwicklung unter Linux). */
function posixPfadPruefen(p, { endungen = null, ordner = false, maxLaenge = 1024 } = {}) {
  if (typeof p !== 'string') return nein('kein Text');
  let s = p;
  if (ordner && s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  if (s.length < 1 || s.length > maxLaenge) return nein('Länge');
  if (UNSICHTBAR.test(s)) return nein('Steuer- oder unsichtbare Zeichen');
  if (!s.startsWith('/') || s.startsWith('//')) return nein('kein absoluter Pfad');
  if (s === '/') return ordner ? { ok: true, pfad: s } : nein('Wurzel ohne Datei');
  for (const t of s.slice(1).split('/')) {
    if (!t) return nein('leerer Teil');
    if (t === '.' || t === '..') return nein('«.» oder «..»');
  }
  if (endungen && !endungen.some((e) => s.toLowerCase().endsWith(e.toLowerCase()))) return nein('Dateiendung');
  return { ok: true, pfad: s };
}

/** Pfad für die Plattform prüfen (Windows streng, sonst POSIX). */
function lokalerPfadPruefen(p, { plattform = process.platform, ...o } = {}) {
  return plattform === 'win32' ? windowsPfadPruefen(p, o) : posixPfadPruefen(p, o);
}

const pfadModul = (plattform = process.platform) => (plattform === 'win32' ? path.win32 : path.posix);

/** Vergleichsform eines Pfads (Windows: ohne Gross/Klein). */
function pfadSchluessel(p, plattform = process.platform) {
  const m = pfadModul(plattform);
  const n = m.normalize(p);
  return plattform === 'win32' ? n.toLowerCase() : n;
}

const gleicherPfad = (a, b, plattform = process.platform) => pfadSchluessel(a, plattform) === pfadSchluessel(b, plattform);

/** Liegt kind innerhalb von eltern (oder ist es eltern)? */
function liegtIn(kind, eltern, plattform = process.platform) {
  const m = pfadModul(plattform);
  const rel = m.relative(pfadSchluessel(eltern, plattform), pfadSchluessel(kind, plattform));
  return rel === '' || (!rel.startsWith('..') && !m.isAbsolute(rel));
}

/** %LOCALAPPDATA% (Windows) bzw. ~/.local/share (sonst; für Tests auch LOCALAPPDATA, wenn absolut). */
function lokalerDatenOrdner({ env = process.env, plattform = process.platform, home = os.homedir() } = {}) {
  if (plattform === 'win32') {
    const la = env.LOCALAPPDATA;
    if (la && windowsPfadPruefen(la, { ordner: true }).ok) return windowsPfadPruefen(la, { ordner: true }).pfad;
    return path.win32.join(home, 'AppData', 'Local');
  }
  if (env.LOCALAPPDATA && posixPfadPruefen(env.LOCALAPPDATA, { ordner: true }).ok) return posixPfadPruefen(env.LOCALAPPDATA, { ordner: true }).pfad;
  return path.posix.join(home, '.local', 'share');
}

/** %LOCALAPPDATA%\Sphere Interactive */
const sphereOrdner = (o = {}) => pfadModul(o.plattform).join(lokalerDatenOrdner(o), 'Sphere Interactive');
/** %LOCALAPPDATA%\Sphere Interactive\Apps – eine Datei pro App (<id>.json) */
const appsOrdner = (o = {}) => pfadModul(o.plattform).join(sphereOrdner(o), 'Apps');
/** %LOCALAPPDATA%\Sphere Interactive\Verknuepfungen – sphere-link-Dateien (wie Planwerk 1.1) */
const verknuepfungsOrdner = (o = {}) => pfadModul(o.plattform).join(sphereOrdner(o), 'Verknuepfungen');
/** %LOCALAPPDATA%\Sphere Interactive\Fenster – Quittungen für den Wechsel im gleichen Fenster (fenster.cjs) */
const fensterOrdner = (o = {}) => pfadModul(o.plattform).join(sphereOrdner(o), 'Fenster');

/**
 * Standard-Installationsorte: %LOCALAPPDATA%\Programs (pro Benutzer: electron-builder one-click, Inno, NSIS) und
 * %ProgramFiles% (für alle Benutzer – nur mit Adminrechten beschreibbar).
 */
function installationsWurzeln({ env = process.env, plattform = process.platform, home = os.homedir() } = {}) {
  const m = pfadModul(plattform);
  const liste = [m.join(lokalerDatenOrdner({ env, plattform, home }), 'Programs')];
  if (plattform === 'win32') {
    for (const k of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)']) {
      const v = env[k];
      const r = v ? windowsPfadPruefen(v, { ordner: true }) : null;
      if (r && r.ok) liste.push(r.pfad);
    }
  }
  const gesehen = new Set();
  return liste.filter((p) => {
    const k = pfadSchluessel(p, plattform);
    if (gesehen.has(k)) return false;
    gesehen.add(k);
    return true;
  });
}

/** Standard-Orte der Programmdatei einer Katalog-App (z. B. …\Programs\zenit\Zenit.exe). */
function standardOrte(eintrag, o = {}) {
  const m = pfadModul(o.plattform);
  const out = [];
  for (const w of installationsWurzeln(o)) {
    for (const ordner of eintrag.ordner) out.push(m.join(w, ...ordner.split('\\'), eintrag.exe));
  }
  return out;
}

/** Liegt die Programmdatei genau an einem Standard-Ort der App (Ordner UND Programmname)? */
function istStandardOrt(exe, eintrag, o = {}) {
  return standardOrte(eintrag, o).some((s) => gleicherPfad(s, exe, o.plattform));
}

/**
 * Ist die Datei ein Windows-Programm (PE)? Liest nur den Kopf: «MZ», Verweis bei 0x3C, dort «PE\0\0».
 * Prüft vorher: gewöhnliche Datei (kein Link, kein Ordner), Grösse plausibel.
 */
function istWindowsProgramm(datei, { minBytes = 64 * 1024, maxBytes = 4 * 1024 * 1024 * 1024 } = {}) {
  let st;
  try {
    st = fs.lstatSync(datei);
  } catch {
    return { ok: false, grund: 'fehlt' };
  }
  if (!st.isFile()) return { ok: false, grund: st.isSymbolicLink() ? 'Verknüpfung (Symlink)' : 'keine Datei' };
  if (st.size < minBytes || st.size > maxBytes) return { ok: false, grund: 'Grösse' };
  let fd;
  try {
    fd = fs.openSync(datei, 'r');
    const kopf = Buffer.alloc(64);
    if (fs.readSync(fd, kopf, 0, 64, 0) !== 64 || kopf[0] !== 0x4d || kopf[1] !== 0x5a) return { ok: false, grund: 'kein Programm (MZ)' };
    const pe = kopf.readUInt32LE(0x3c);
    if (pe < 64 || pe > 64 * 1024 || pe + 4 > st.size) return { ok: false, grund: 'kein Programm (PE-Verweis)' };
    const sig = Buffer.alloc(4);
    if (fs.readSync(fd, sig, 0, 4, pe) !== 4 || sig.toString('latin1') !== 'PE\u0000\u0000') return { ok: false, grund: 'kein Programm (PE)' };
    return { ok: true, groesse: st.size };
  } catch (e) {
    return { ok: false, grund: `nicht lesbar (${e.code || e.message})` };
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

/** Gewöhnliche, lesbare Datei (kein Symlink, kein Ordner) bis maxBytes? */
function istGewoehnlicheDatei(datei, { maxBytes = Infinity } = {}) {
  try {
    const st = fs.lstatSync(datei);
    return st.isFile() && st.size <= maxBytes;
  } catch {
    return false;
  }
}

/** Ergibt der echte Pfad (Abzweigungen/Links aufgelöst) wieder einen gültigen, gleichen Pfad? */
function echterPfadGleich(datei, plattform = process.platform) {
  try {
    const echt = fs.realpathSync.native(datei);
    return lokalerPfadPruefen(echt, { plattform }).ok && gleicherPfad(echt, datei, plattform);
  } catch {
    return false;
  }
}

/** JSON atomar schreiben (erst .tmp, dann umbenennen). */
function jsonAtomarSchreiben(datei, daten, modus = 0o600) {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.${process.pid}.${Date.now().toString(36)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(daten, null, 2) + '\n', { mode: modus });
    fs.renameSync(tmp, datei);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* egal */
    }
    throw e;
  }
}

/** Binärdaten atomar schreiben (tmp + fsync + umbenennen), wie writeAtomic in Planwerk. */
function binaerAtomarSchreiben(datei, daten, modus = 0o600) {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.${process.pid}.${Date.now().toString(36)}.tmp`;
  let fd;
  try {
    fd = fs.openSync(tmp, 'w', modus);
    fs.writeSync(fd, daten);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, datei);
  } catch (e) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* egal */
      }
    }
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* egal */
    }
    throw e;
  }
}

/** Kleine JSON-Datei sicher lesen: gewöhnliche Datei, höchstens maxBytes, Ergebnis ein einfaches Objekt. */
function kleineJsonDateiLesen(datei, maxBytes = 64 * 1024) {
  let st;
  try {
    st = fs.lstatSync(datei);
  } catch {
    return { ok: false, grund: 'fehlt' };
  }
  if (!st.isFile()) return { ok: false, grund: 'keine gewöhnliche Datei' };
  if (st.size > maxBytes) return { ok: false, grund: 'zu gross' };
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(datei, 'utf8'));
  } catch {
    return { ok: false, grund: 'kein gültiges JSON' };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, grund: 'kein Objekt' };
  return { ok: true, daten: obj };
}

module.exports = {
  windowsPfadPruefen,
  posixPfadPruefen,
  lokalerPfadPruefen,
  pfadModul,
  pfadSchluessel,
  gleicherPfad,
  liegtIn,
  lokalerDatenOrdner,
  sphereOrdner,
  appsOrdner,
  verknuepfungsOrdner,
  fensterOrdner,
  installationsWurzeln,
  standardOrte,
  istStandardOrt,
  istWindowsProgramm,
  istGewoehnlicheDatei,
  echterPfadGleich,
  jsonAtomarSchreiben,
  binaerAtomarSchreiben,
  kleineJsonDateiLesen,
};
