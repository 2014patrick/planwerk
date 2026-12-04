// App-Leiste: reine Logik ohne DOM (unter Node testbar). Wird von app-leiste.js benutzt.

export const GRUPPEN = Object.freeze([
  Object.freeze({ id: 'office', titel: 'Sphere Office' }),
  Object.freeze({ id: 'weitere', titel: 'Weitere Apps' }),
]);

const ZUSTAENDE = ['aktuell', 'bereit', 'bestaetigen', 'fehlt'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FARBE_RE = /^#[0-9A-Fa-f]{6}$/;
const STANDARD_FARBE = '#9CB5CE';

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').slice(0, max) : '');

/**
 * Prüft die Liste aus der Quelle (Hauptprozess) – die Oberfläche übernimmt nur, was sie versteht.
 * Ungültige Einträge fallen weg, doppelte IDs zählen einmal.
 */
export function eintraegePruefen(liste) {
  if (!Array.isArray(liste)) return [];
  const out = [];
  const ids = new Set();
  for (const e of liste.slice(0, 60)) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !ID_RE.test(e.id) || ids.has(e.id)) continue;
    const name = text(e.name, 60).trim();
    if (!name || !ZUSTAENDE.includes(e.zustand)) continue;
    ids.add(e.id);
    out.push(
      Object.freeze({
        id: e.id,
        name,
        beschreibung: text(e.beschreibung, 80).trim(),
        gruppe: GRUPPEN.some((g) => g.id === e.gruppe) ? e.gruppe : 'weitere',
        taste: Number.isInteger(e.taste) && e.taste >= 1 && e.taste <= 9 ? e.taste : null,
        farbe: typeof e.farbe === 'string' && FARBE_RE.test(e.farbe) ? e.farbe : STANDARD_FARBE,
        zustand: e.zustand,
        version: typeof e.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(e.version) ? e.version : null,
        installierbar: e.installierbar === true,
      }),
    );
  }
  return out;
}

/** Einträge nach Gruppen (Reihenfolge wie geliefert, leere Gruppen weg). */
export function gruppieren(eintraege) {
  return GRUPPEN.map((g) => ({ id: g.id, titel: g.titel, eintraege: eintraege.filter((e) => e.gruppe === g.id) })).filter((g) => g.eintraege.length);
}

/**
 * Tastenkürzel der App-Leiste:
 *   Alt+A        Leiste öffnen/schliessen
 *   Alt+1 … 9    direkt zur App mit dieser Ziffer
 * Nie mit Strg (Alt Gr = Strg+Alt: auf Schweizer Tastaturen kommen so @ # | € – das darf nie abgefangen werden),
 * nie mit Umschalt/Win, nie bei gehaltener Taste oder Texteingabe (IME). Ziffern nur aus der oberen Reihe – Alt+Ziffernblock
 * ist unter Windows die Eingabe von Sonderzeichen (Alt+0169 = ©).
 */
export function tasteAuswerten(e) {
  if (!e || e.isComposing || e.repeat) return null;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  const key = typeof e.key === 'string' ? e.key : '';
  if (key.toLowerCase() === 'a' || ((key === '' || key === 'Unidentified') && e.code === 'KeyA')) return { typ: 'leiste' };
  const m = /^Digit([1-9])$/.exec(typeof e.code === 'string' ? e.code : '');
  if (m) return { typ: 'app', taste: +m[1] };
  return null;
}

// Tasten, die das offene Feld selbst verarbeitet (Navigation, Auswahl, Schliessen, Fokus) – dazu alle Zeichen.
const FELD_TASTEN = new Set([
  'Enter', 'Escape', 'Esc', 'Tab', 'Backspace', 'Delete', 'Del', 'Spacebar',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Up', 'Down', 'Left', 'Right',
  'Home', 'End', 'PageUp', 'PageDown',
]);

/**
 * Behält die Leiste diese Taste (gibt sie nicht an die App weiter)?
 *   ort 'feld':  Fokus im offenen Feld – alle Zeichen (auch mit Umschalt, Ziffern, Leertaste), Enter, Esc, Tab,
 *                Pfeile, Pos1/Ende, Bild auf/ab, Rücktaste, Entf. Sonst lösten sie Kürzel der App aus (Buchstabe =
 *                Werkzeug, Entf = Auswahl löschen, Enter/Esc …), während man in der Leiste ist.
 *   ort 'knopf': Fokus auf dem Knopf – offen wie im Feld, geschlossen nur Enter und Leertaste (öffnen).
 * Nie: Kombinationen mit Strg, Alt oder Win (Befehle der App, Alt Gr = Strg+Alt) und F1–F24 – die gehen immer an
 * die App. Alt+A und Alt+1 … 9 behandelt tasteAuswerten.
 */
export function leisteBehaeltTaste(e, { ort, offen = false } = {}) {
  if (!e || e.ctrlKey || e.altKey || e.metaKey) return false;
  const key = typeof e.key === 'string' ? e.key : '';
  if (ort === 'feld' || (ort === 'knopf' && offen)) return key.length === 1 || FELD_TASTEN.has(key);
  if (ort === 'knopf') return key === 'Enter' || key === ' ' || key === 'Spacebar';
  return false;
}

/**
 * Nächste Kachel bei Pfeiltasten im Raster mit Gruppen. laengen: Anzahl Kacheln pro Gruppe (flach durchnummeriert),
 * spalten: Kacheln pro Zeile, index: aktuelle Kachel, richtung: 'links'|'rechts'|'oben'|'unten'|'anfang'|'ende'.
 * Oben/unten springen über Gruppengrenzen in dieselbe Spalte (bzw. die letzte vorhandene).
 */
export function navigation(laengen, spalten, index, richtung) {
  const gesamt = laengen.reduce((a, b) => a + b, 0);
  if (!gesamt) return -1;
  const i = Math.min(Math.max(0, index | 0), gesamt - 1);
  const s = Math.max(1, spalten | 0);
  if (richtung === 'anfang') return 0;
  if (richtung === 'ende') return gesamt - 1;
  if (richtung === 'links') return Math.max(0, i - 1);
  if (richtung === 'rechts') return Math.min(gesamt - 1, i + 1);
  // Zeilen aller Gruppen: [{ start, anzahl }]
  const zeilen = [];
  let start = 0;
  for (const n of laengen) {
    for (let z = 0; z < n; z += s) zeilen.push({ start: start + z, anzahl: Math.min(s, n - z) });
    start += n;
  }
  const zi = zeilen.findIndex((z) => i >= z.start && i < z.start + z.anzahl);
  const spalte = i - zeilen[zi].start;
  const ziel = richtung === 'oben' ? zi - 1 : richtung === 'unten' ? zi + 1 : zi;
  if (ziel < 0 || ziel >= zeilen.length) return i;
  return zeilen[ziel].start + Math.min(spalte, zeilen[ziel].anzahl - 1);
}

/** Nächster Eintrag ab start (ohne start selbst, ringsum), dessen Name mit dem Buchstaben beginnt; sonst -1. */
export function typAhead(eintraege, start, buchstabe) {
  if (typeof buchstabe !== 'string' || buchstabe.length !== 1 || !/\p{L}|\p{N}/u.test(buchstabe)) return -1;
  const b = buchstabe.toLocaleLowerCase('de-CH');
  const n = eintraege.length;
  for (let k = 1; k <= n; k++) {
    const i = (((start | 0) + k) % n + n) % n;
    if (eintraege[i].name.toLocaleLowerCase('de-CH').startsWith(b)) return i;
  }
  return -1;
}

/** Beschriftung einer Kachel für Screenreader. */
export function kachelBeschriftung(e) {
  let t = e.beschreibung ? `${e.name}, ${e.beschreibung}` : e.name;
  if (e.zustand === 'aktuell') t += ', geöffnet';
  else if (e.zustand === 'fehlt') t += e.installierbar ? ', nicht installiert – Download-Seite öffnen' : ', nicht installiert';
  if (e.taste) t += `, Alt+${e.taste}`;
  return t;
}

/** Was ein Klick auf die Kachel tut: 'schliessen' | 'starten' | 'installieren' | 'nichts'. */
export function kachelAktion(e) {
  if (!e) return 'nichts';
  if (e.zustand === 'aktuell') return 'schliessen';
  if (e.zustand === 'fehlt') return e.installierbar ? 'installieren' : 'nichts';
  return 'starten';
}

/** Anfangsbuchstabe für Kacheln ohne Symbol. */
export function ersatzBuchstabe(name) {
  const m = /[\p{L}\p{N}]/u.exec(name || '');
  return m ? m[0].toLocaleUpperCase('de-CH') : '?';
}

/**
 * Lage des Feldes unter (oder über) dem Knopf, ganz im Fenster. knopf: { left, right, top, bottom },
 * feld: { breite, hoehe } (natürliche Grösse), fenster: { breite, hoehe }.
 * Ergebnis { links, oben, maxHoehe } in px – maxHoehe nur, wenn das Feld weder unten noch oben ganz Platz hat:
 * dann auf der Seite mit mehr Platz, nie über dem Knopf, Inhalt scrollt (mindestens 120 px).
 */
export function feldLage(knopf, feld, fenster, abstand = 6, rand = 8) {
  const fb = Math.min(feld.breite, fenster.breite - 2 * rand);
  let links = knopf.left;
  if (links + fb > fenster.breite - rand) links = knopf.right - fb;
  links = Math.max(rand, Math.min(links, fenster.breite - rand - fb));
  const unten = knopf.bottom + abstand;
  const platzUnten = fenster.hoehe - rand - unten;
  const platzOben = knopf.top - abstand - rand;
  let oben;
  let maxHoehe = null;
  if (feld.hoehe <= platzUnten) oben = unten;
  else if (feld.hoehe <= platzOben) oben = knopf.top - abstand - feld.hoehe;
  else if (platzUnten >= platzOben) {
    oben = unten;
    maxHoehe = Math.max(120, platzUnten);
  } else {
    maxHoehe = Math.max(120, platzOben);
    oben = Math.max(rand, knopf.top - abstand - maxHoehe);
  }
  return { links: Math.round(links), oben: Math.round(oben), maxHoehe: maxHoehe === null ? null : Math.round(maxHoehe) };
}
