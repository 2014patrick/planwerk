'use strict';
// Installierte Sphere-Apps finden – aus drei Quellen, in dieser Reihenfolge:
//   1. Registrierung der App (%LOCALAPPDATA%\Sphere Interactive\Apps\<id>.json)
//   2. Uninstall-Eintrag pro Benutzer (HKCU), Anzeigename UND Herausgeber müssen zum Katalog passen
//   3. Standard-Installationsort (%LOCALAPPDATA%\Programs\<ordner>\<Programm>.exe, %ProgramFiles%\…)
// Jeder Kandidat wird gleich streng geprüft: gültiger lokaler Pfad (nie UNC), Programmname laut Katalog,
// gewöhnliche Datei (kein Symlink, echter Pfad gleich), Windows-Programm (MZ/PE).
// «standardort: true» heisst: liegt genau am Standard-Ort → ohne Rückfrage vertrauenswürdig. Alles andere
// (portable Versionen, Ordner-Versionen) startet der Verbund erst nach einmaliger Bestätigung (siehe verbund.cjs).

const { KATALOG, katalogEintrag } = require('./katalog.cjs');
const { registrierungLesen } = require('./registrierung.cjs');
const { lokalerPfadPruefen, pfadModul, istStandardOrt, standardOrte, istWindowsProgramm, echterPfadGleich } = require('./pfade.cjs');

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:\.\d{1,5})?$/;

/** Version aus dem Uninstall-Eintrag («1.4.1» oder «1.4.1.0») → «1.4.1», sonst null. */
function versionNormal(v) {
  const m = typeof v === 'string' ? VERSION_RE.exec(v.trim()) : null;
  return m ? `${+m[1]}.${+m[2]}.${+m[3]}` : null;
}

/**
 * Prüft eine mögliche Programmdatei einer Katalog-App. { ok: true, exe } oder { ok: false, grund }.
 * Reihenfolge: zuerst nur Text (Pfad, Name), erst dann die Platte – ein ungültiger Pfad wird nie angefasst.
 */
function kandidatPruefen(exe, eintrag, { plattform = process.platform, mitPe = true } = {}) {
  const p = lokalerPfadPruefen(exe, { plattform, endungen: ['.exe'] });
  if (!p.ok) return { ok: false, grund: `Pfad (${p.grund})` };
  if (!eintrag.exeMuster.test(pfadModul(plattform).basename(p.pfad))) return { ok: false, grund: 'Programmname passt nicht' };
  if (mitPe) {
    const pe = istWindowsProgramm(p.pfad);
    if (!pe.ok) return { ok: false, grund: pe.grund };
  }
  if (!echterPfadGleich(p.pfad, plattform)) return { ok: false, grund: 'Pfad führt woandershin (Verknüpfung)' };
  return { ok: true, exe: p.pfad };
}

/** Passt der Anzeigename eines Uninstall-Eintrags («Zenit» oder «Zenit 1.4.1») zur App? */
function anzeigenamePasst(name, eintrag) {
  if (typeof name !== 'string') return false;
  return eintrag.anzeigename.some((a) => name === a || (name.startsWith(a + ' ') && VERSION_RE.test(name.slice(a.length + 1).trim())));
}

/** Erster Pfad in Anführungszeichen bzw. bis zum ersten Leerzeichen (UninstallString, DisplayIcon). */
function ersterPfad(s) {
  if (typeof s !== 'string' || !s) return null;
  const t = s.trim();
  if (t.startsWith('"')) {
    const e = t.indexOf('"', 1);
    return e > 1 ? t.slice(1, e) : null;
  }
  const ohneIndex = t.replace(/,\s*-?\d+$/, '');
  const m = /^(.*?\.(?:exe|ico))(?:\s|$)/i.exec(ohneIndex);
  return m ? m[1] : ohneIndex.split(' ')[0];
}

/** Mögliche Programmdateien aus einem Uninstall-Eintrag (Ordner aus InstallLocation, UninstallString, DisplayIcon). */
function kandidatenAusDeinstallation(d, eintrag, plattform = process.platform) {
  const m = pfadModul(plattform);
  const ordner = [];
  if (d.ort) ordner.push(d.ort.replace(/[\\/]+$/, ''));
  const deinst = ersterPfad(d.deinstallieren);
  if (deinst) ordner.push(m.dirname(deinst));
  const sym = ersterPfad(d.symbol);
  const out = [];
  if (sym && /\.exe$/i.test(sym)) out.push(sym);
  if (sym) ordner.push(m.dirname(sym));
  for (const o of ordner) {
    if (o && lokalerPfadPruefen(o, { plattform, ordner: true }).ok) out.push(m.join(o, eintrag.exe));
  }
  return [...new Set(out)];
}

/**
 * Sucht eine App. Ergebnis (eingefroren):
 * { id, installiert, exe, version, art, quelle: 'registrierung'|'deinstallation'|'standardort'|null,
 *   standardort, registrierung (geprüfte Daten oder null), hinweise[] }
 * deinstallation: async () => Einträge (nur aufgerufen, wenn Registrierung nichts ergibt).
 */
async function appFinden(id, { appsOrdner, deinstallation = async () => [], plattform = process.platform, env = process.env, home } = {}) {
  const eintrag = katalogEintrag(id);
  if (!eintrag) throw new Error(`Unbekannte App ${id}`);
  const o = { plattform, env, home };
  const hinweise = [];
  const fund = (exe, quelle, version, art, registrierung) =>
    Object.freeze({
      id,
      installiert: true,
      exe,
      version,
      art,
      quelle,
      standardort: istStandardOrt(exe, eintrag, o),
      registrierung,
      hinweise: Object.freeze(hinweise),
    });

  // 1. Registrierung
  let registrierung = null;
  if (appsOrdner) {
    const r = registrierungLesen({ ordner: appsOrdner, app: id, plattform });
    if (r.ok) {
      registrierung = r.daten;
      const k = kandidatPruefen(r.daten.exe, eintrag, { plattform });
      if (k.ok) return fund(k.exe, 'registrierung', r.daten.version, r.daten.art, registrierung);
      hinweise.push(`Registrierung: ${k.grund}`);
    } else if (r.grund !== 'fehlt') {
      hinweise.push(`Registrierung: ${r.grund}`);
    }
  }

  // 2. Uninstall-Einträge (HKCU)
  let eintraege = [];
  try {
    eintraege = (await deinstallation()) || [];
  } catch {
    eintraege = [];
  }
  for (const d of eintraege) {
    if (!anzeigenamePasst(d.anzeigename, eintrag)) continue;
    if (eintrag.herausgeber.length && !eintrag.herausgeber.includes(d.herausgeber)) continue;
    for (const kandidat of kandidatenAusDeinstallation(d, eintrag, plattform)) {
      const k = kandidatPruefen(kandidat, eintrag, { plattform });
      if (k.ok) return fund(k.exe, 'deinstallation', versionNormal(d.version), 'installer', registrierung);
    }
    hinweise.push('Uninstall-Eintrag ohne gültiges Programm');
  }

  // 3. Standard-Orte
  for (const s of standardOrte(eintrag, o)) {
    const k = kandidatPruefen(s, eintrag, { plattform });
    if (k.ok) return fund(k.exe, 'standardort', registrierung ? registrierung.version : null, 'installer', registrierung);
  }

  return Object.freeze({
    id,
    installiert: false,
    exe: null,
    version: null,
    art: null,
    quelle: null,
    standardort: false,
    registrierung,
    hinweise: Object.freeze(hinweise),
  });
}

/** Sucht alle Katalog-Apps (Uninstall-Einträge höchstens einmal gelesen). Ergebnis: Map id → Fund. */
async function appsFinden({ appsOrdner, deinstallation = async () => [], plattform = process.platform, env = process.env, home, ids = null } = {}) {
  let cache = null;
  const einmal = () => (cache = cache || Promise.resolve().then(deinstallation).catch(() => []));
  const out = new Map();
  for (const e of KATALOG) {
    if (ids && !ids.includes(e.id)) continue;
    out.set(e.id, await appFinden(e.id, { appsOrdner, deinstallation: einmal, plattform, env, home }));
  }
  return out;
}

module.exports = { appFinden, appsFinden, kandidatPruefen, anzeigenamePasst, kandidatenAusDeinstallation, versionNormal, ersterPfad };
