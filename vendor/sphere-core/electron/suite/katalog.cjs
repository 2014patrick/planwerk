'use strict';
// Katalog aller bekannten Sphere-Apps – fest im Code.
//
// Namen, Beschreibungen, Farben, Download-Seiten, Programmnamen und Installationsorte kommen IMMER von hier.
// Registrierungsdateien, Registry-Einträge oder Links können den Katalog nie erweitern oder überschreiben:
// eine App, die hier fehlt, erscheint nirgends und wird nie gestartet.
//
// leiste:  'immer'       in der App-Leiste, auch wenn nicht installiert (grau mit «Installieren»)
//          'installiert' nur wenn auf dem PC gefunden
//          'nie'         nie (geplant, oder Werkzeug mit Adminrechten wie Tabula/PC-Wartung)
// beschreibung: Untertitel der Kachel – höchstens 15 Zeichen (sonst abgeschnitten)
// taste:   feste Ziffer für Alt+1 … Alt+9 (unabhängig davon, was installiert ist)
// ordner:  Standard-Installationsordner unter %LOCALAPPDATA%\Programs bzw. %ProgramFiles% (ohne Rückfrage vertraut).
//          electron-builder (NSIS one-click, pro Benutzer) nimmt den Paketnamen (z. B. «zenit»), Inno/NSIS eigene Namen.
// anzeigename/herausgeber: Uninstall-Eintrag (HKCU) – DisplayName (auch «Name 1.2.3») und Publisher müssen passen.

const RELEASES = (repo) => `https://github.com/2014patrick/${repo}/releases/latest`;
const SPHERE = Object.freeze(['Sphere Interactive']);
const PATRICK = Object.freeze(['Patrick Thommen', 'Sphere Interactive']);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Erlaubte Programmnamen: «Zenit.exe», «Zenit-x64.exe», «Planwerk-1.1.0-portable.exe», «Zenit (1).exe» … */
function muster(name) {
  const n = escapeRe(name).replace(/ /g, '[ _-]');
  return new RegExp(`^${n}(?:[ ._-][A-Za-z0-9 ._()-]{0,60})?\\.exe$`, 'i');
}

const ROH = [
  // ---------------------------------------------------------------- Sphere Office
  {
    id: 'zenit', name: 'Zenit', beschreibung: 'Kalender', gruppe: 'office', leiste: 'immer', taste: 1, farbe: '#9CB5CE',
    schema: 'zenit', technik: 'electron', exe: 'Zenit.exe', exeMuster: muster('Zenit'), ordner: ['zenit'],
    anzeigename: ['Zenit'], herausgeber: SPHERE, download: RELEASES('zenit-releases'),
  },
  {
    // Mail nimmt Links als «mailto:» an (eigene Verarbeitung seit 1.0) – kein eigenes Schema.
    id: 'mail', name: 'Mail', beschreibung: 'E-Mail', gruppe: 'office', leiste: 'immer', taste: 2, farbe: '#8FB6DD',
    schema: null, technik: 'electron', exe: 'Mail.exe', exeMuster: /^Mail\.exe$/i, ordner: ['mail'],
    anzeigename: ['Mail'], herausgeber: SPHERE, download: RELEASES('mail-releases'),
  },
  {
    id: 'planwerk', name: 'Planwerk', beschreibung: 'Projekte', gruppe: 'office', leiste: 'immer', taste: 3,
    farbe: '#E8A530', schema: 'planwerk', technik: 'electron', exe: 'Planwerk.exe', exeMuster: muster('Planwerk'),
    ordner: ['planwerk'], anzeigename: ['Planwerk'], herausgeber: SPHERE, download: RELEASES('planwerk-releases'),
  },
  {
    // Veröffentlicht seit 0.1.1 (folio-releases, signiert): immer in der Leiste, sonst grau mit «Installieren».
    id: 'folio', name: 'Folio', beschreibung: 'PDF und Pläne', gruppe: 'office', leiste: 'immer', taste: 4,
    farbe: '#3FB6C3', schema: 'folio', technik: 'electron', exe: 'Folio.exe', exeMuster: muster('Folio'), ordner: ['folio'],
    anzeigename: ['Folio'], herausgeber: SPHERE, download: RELEASES('folio-releases'), dateien: ['.pdf'],
  },
  {
    // Tabellen (wie Excel), in Arbeit seit 04.12.2026. Bis zur ersten Veröffentlichung nur, wenn installiert
    // (keine Download-Seite); danach wie Folio: leiste 'immer', download RELEASES('raster-releases').
    id: 'raster', name: 'Raster', beschreibung: 'Tabellen', gruppe: 'office', leiste: 'installiert', taste: 5,
    farbe: '#2FA46F', schema: 'raster', technik: 'electron', exe: 'Raster.exe', exeMuster: muster('Raster'),
    ordner: ['raster'], anzeigename: ['Raster'], herausgeber: SPHERE, download: null, dateien: ['.xlsx', '.xlsm', '.csv'],
  },
  {
    id: 'text', name: 'Text', beschreibung: 'Texte', gruppe: 'office', leiste: 'nie', taste: 6, farbe: '#8FB6DD',
    schema: null, technik: 'electron', exe: 'Text.exe', exeMuster: muster('Text'), ordner: ['text'], anzeigename: ['Text'],
    herausgeber: SPHERE, download: null, geplant: true,
  },
  {
    id: 'praesentation', name: 'Präsentation', beschreibung: 'Präsentationen', gruppe: 'office', leiste: 'nie', taste: 7,
    farbe: '#E2B35C', schema: null, technik: 'electron', exe: 'Praesentation.exe', exeMuster: muster('Praesentation'),
    ordner: ['praesentation'], anzeigename: ['Präsentation'], herausgeber: SPHERE, download: null, geplant: true,
  },
  {
    // Im Verbund ohne gemeinsame Entsperrung: nur Leiste/Start; Passwörter nur einzeln über Bastion (docs/verbund.md).
    id: 'bastion', name: 'Bastion', beschreibung: 'Passwörter', gruppe: 'office', leiste: 'immer', taste: 8,
    farbe: '#7C6CFF', schema: null, technik: 'rust', exe: 'Bastion.exe', exeMuster: muster('Bastion'), ordner: ['Bastion'],
    anzeigename: ['Bastion'], herausgeber: SPHERE, download: RELEASES('bastion-releases'),
  },
  // ---------------------------------------------------------------- weitere Sphere-Apps (nur wenn installiert)
  {
    // Office-Installer (Schritt 4, Repo sphere-office). «Installieren» in der Leiste öffnet ihn mit --auswahl=<id>,
    // wenn er da ist (geprüfte Downloads), sonst die Download-Seite der App.
    id: 'sphere-office', name: 'Sphere Office', beschreibung: 'Apps verwalten', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#9CB5CE', schema: null, technik: 'electron', exe: 'Sphere Office.exe', exeMuster: muster('Sphere Office'),
    ordner: ['sphere-office'], anzeigename: ['Sphere Office'], herausgeber: SPHERE, download: null,
  },
  {
    id: 'orbit', name: 'Orbit', beschreibung: 'Zeiterfassung', gruppe: 'weitere', leiste: 'installiert', taste: 9,
    farbe: '#96AFC8', schema: null, technik: 'go', exe: 'Orbit.exe', exeMuster: muster('Orbit'), ordner: ['Orbit'],
    anzeigename: ['Orbit'], herausgeber: SPHERE, download: RELEASES('orbit-releases'),
  },
  {
    id: 'komma', name: 'Komma', beschreibung: 'Rechtschreibung', gruppe: 'weitere', leiste: 'installiert', taste: null,
    farbe: '#1ED69A', schema: null, technik: 'go', exe: 'Komma.exe', exeMuster: muster('Komma'), ordner: ['Komma'],
    anzeigename: ['Komma'], herausgeber: SPHERE, download: RELEASES('komma-releases'),
  },
  {
    id: 'abendrot', name: 'Abendrot', beschreibung: 'Bildschirmfarbe', gruppe: 'weitere', leiste: 'installiert', taste: null,
    farbe: '#E2A15C', schema: null, technik: 'dotnet', exe: 'Abendrot.exe', exeMuster: muster('Abendrot'),
    ordner: ['Sphere Interactive\\Abendrot', 'Abendrot'], anzeigename: ['Abendrot'], herausgeber: SPHERE,
    download: RELEASES('abendrot-updates'),
  },
  {
    id: 'batzen', name: 'Batzen', beschreibung: 'Finanzen', gruppe: 'weitere', leiste: 'installiert', taste: null,
    farbe: '#C9A84A', schema: null, technik: 'electron', exe: 'Batzen.exe', exeMuster: muster('Batzen'), ordner: ['batzen'],
    anzeigename: ['Batzen'], herausgeber: PATRICK, download: RELEASES('batzen-releases'),
  },
  {
    id: 'leitdim', name: 'LeitDim', beschreibung: 'Leitungen', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#3E9BE0', schema: null, technik: 'electron', exe: 'LeitDim.exe', exeMuster: muster('LeitDim'),
    ordner: ['leitdim'], anzeigename: ['LeitDim'], herausgeber: PATRICK, download: RELEASES('leitdim-releases'),
  },
  {
    id: 'support-center', name: 'Support Center', beschreibung: 'Support', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#E8A530', schema: null, technik: 'electron', exe: 'Support Center.exe',
    exeMuster: muster('Support Center'), ordner: ['support-center'], anzeigename: ['Support Center'], herausgeber: SPHERE,
    download: RELEASES('support-center-releases'),
  },
  {
    id: 'support-desk', name: 'Support Desk', beschreibung: 'Support-Team', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#E8A530', schema: null, technik: 'electron', exe: 'Support Desk.exe', exeMuster: muster('Support Desk'),
    ordner: ['support-desk'], anzeigename: ['Support Desk'], herausgeber: SPHERE, download: null,
  },
  {
    id: 'batzen-lizenzen', name: 'Batzen Lizenzen', beschreibung: 'Lizenzen', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#C9A84A', schema: null, technik: 'electron', exe: 'Batzen Lizenzen.exe',
    exeMuster: muster('Batzen Lizenzen'), ordner: ['batzen-lizenzen'], anzeigename: ['Batzen Lizenzen'], herausgeber: PATRICK,
    download: null,
  },
  {
    id: 'leitdim-lizenzen', name: 'LeitDim Lizenzen', beschreibung: 'Lizenzen', gruppe: 'weitere', leiste: 'installiert',
    taste: null, farbe: '#3E9BE0', schema: null, technik: 'electron', exe: 'LeitDim Lizenzen.exe',
    exeMuster: muster('LeitDim Lizenzen'), ordner: ['leitdim-lizenzen'], anzeigename: ['LeitDim Lizenzen'],
    herausgeber: PATRICK, download: null,
  },
  // Werkzeuge mit Adminrechten: nie aus der Leiste starten (sie verlangen UAC, ein Start über spawn scheitert ohnehin).
  {
    id: 'tabula', name: 'Tabula', beschreibung: 'PC aufsetzen', gruppe: 'weitere', leiste: 'nie', taste: null, farbe: '#C9A84A',
    schema: null, technik: 'electron', exe: 'Tabula.exe', exeMuster: muster('Tabula'), ordner: ['tabula'],
    anzeigename: ['Tabula'], herausgeber: PATRICK, download: null, adminrechte: true,
  },
  {
    id: 'pc-wartung', name: 'PC-Wartung', beschreibung: 'Wartung', gruppe: 'weitere', leiste: 'nie', taste: null,
    farbe: '#E8A530', schema: null, technik: 'dotnet', exe: 'PC-Wartung.exe', exeMuster: muster('PC-Wartung'), ordner: [],
    anzeigename: ['PC-Wartung'], herausgeber: SPHERE, download: null, adminrechte: true,
  },
];

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DOWNLOAD_RE = /^https:\/\/(?:github\.com\/2014patrick\/[a-z0-9-]+\/releases\/latest|(?:www\.)?sphere-interactive\.com\/[A-Za-z0-9/_#?=&.-]*)$/;
const GRUPPEN = ['office', 'weitere'];
const LEISTE = ['immer', 'installiert', 'nie'];

function einfrieren(e) {
  return Object.freeze({
    id: e.id,
    name: e.name,
    beschreibung: e.beschreibung,
    gruppe: e.gruppe,
    leiste: e.leiste,
    taste: e.taste == null ? null : e.taste,
    farbe: e.farbe,
    schema: e.schema || null,
    technik: e.technik,
    exe: e.exe,
    exeMuster: e.exeMuster,
    ordner: Object.freeze([...(e.ordner || [])]),
    anzeigename: Object.freeze([...(e.anzeigename || [])]),
    herausgeber: Object.freeze([...(e.herausgeber || [])]),
    download: e.download || null,
    dateien: Object.freeze([...(e.dateien || [])]),
    geplant: !!e.geplant,
    adminrechte: !!e.adminrechte,
  });
}

/** Alle bekannten Apps in Anzeige-Reihenfolge (eingefroren). */
const KATALOG = Object.freeze(ROH.map(einfrieren));
const NACH_ID = new Map(KATALOG.map((e) => [e.id, e]));

/** Katalog-Eintrag zu einer ID oder null (nur exakte, bekannte IDs). */
function katalogEintrag(id) {
  return typeof id === 'string' && NACH_ID.has(id) ? NACH_ID.get(id) : null;
}

/** Katalog-Eintrag zu einem Link-Schema (z. B. «zenit») oder null. */
function eintragFuerSchema(schema) {
  if (typeof schema !== 'string') return null;
  const s = schema.toLowerCase();
  return KATALOG.find((e) => e.schema === s) || null;
}

/** Prüft den Katalog auf innere Widersprüche (für Tests und beim Laden). Wirft bei einem Fehler. */
function katalogPruefen(liste = KATALOG) {
  const ids = new Set();
  const tasten = new Set();
  const schemata = new Set();
  for (const e of liste) {
    if (!ID_RE.test(e.id)) throw new Error(`Katalog: ID ungültig: ${e.id}`);
    if (ids.has(e.id)) throw new Error(`Katalog: ID doppelt: ${e.id}`);
    ids.add(e.id);
    if (!e.name || typeof e.name !== 'string' || e.name.length > 40) throw new Error(`Katalog: Name fehlt (${e.id})`);
    if (!e.beschreibung || e.beschreibung.length > 15) throw new Error(`Katalog: Beschreibung fehlt oder länger als 15 Zeichen (${e.id})`);
    if (!GRUPPEN.includes(e.gruppe)) throw new Error(`Katalog: Gruppe ungültig (${e.id})`);
    if (!LEISTE.includes(e.leiste)) throw new Error(`Katalog: leiste ungültig (${e.id})`);
    if (e.taste !== null) {
      if (!Number.isInteger(e.taste) || e.taste < 1 || e.taste > 9) throw new Error(`Katalog: Taste ungültig (${e.id})`);
      if (tasten.has(e.taste)) throw new Error(`Katalog: Taste doppelt (${e.id})`);
      tasten.add(e.taste);
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(e.farbe)) throw new Error(`Katalog: Farbe ungültig (${e.id})`);
    if (e.schema !== null) {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(e.schema) || ['http', 'https', 'file', 'mailto', 'javascript', 'data'].includes(e.schema)) {
        throw new Error(`Katalog: Schema ungültig (${e.id})`);
      }
      if (schemata.has(e.schema)) throw new Error(`Katalog: Schema doppelt (${e.id})`);
      schemata.add(e.schema);
    }
    if (!(e.exeMuster instanceof RegExp) || !e.exeMuster.test(e.exe)) throw new Error(`Katalog: Programmname passt nicht zum Muster (${e.id})`);
    if (/[\\/:*?"<>|]/.test(e.exe) || !/\.exe$/i.test(e.exe)) throw new Error(`Katalog: Programmname ungültig (${e.id})`);
    for (const o of e.ordner) {
      if (!o || /(^|\\)\.\.?(\\|$)|[/:*?"<>|]|^\\|\\$/.test(o)) throw new Error(`Katalog: Ordner ungültig (${e.id})`);
    }
    if (e.download !== null && !DOWNLOAD_RE.test(e.download)) throw new Error(`Katalog: Download-Seite ungültig (${e.id})`);
    if (e.leiste === 'immer' && !e.download) throw new Error(`Katalog: «immer» in der Leiste braucht eine Download-Seite (${e.id})`);
    if (e.adminrechte && e.leiste !== 'nie') throw new Error(`Katalog: Apps mit Adminrechten nie in der Leiste (${e.id})`);
    for (const d of e.dateien) if (!/^\.[a-z0-9]{1,8}$/.test(d)) throw new Error(`Katalog: Dateiendung ungültig (${e.id})`);
  }
  return true;
}

katalogPruefen();

module.exports = { KATALOG, katalogEintrag, eintragFuerSchema, katalogPruefen, ID_RE, DOWNLOAD_RE };
