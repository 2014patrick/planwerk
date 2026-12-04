'use strict';
// createVerbund(): alles, was eine App für den Verbund braucht – Anmeldung, App-Leiste (Liste, Starten,
// Installieren), Querverbindungen (Links, mailto, Dateien), Befehlszeile, Protokoll, IPC.
// Ohne Electron testbar: Electron-Teile (Dialog, shell, ipcMain, app) werden von der App übergeben.

const os = require('node:os');
const { KATALOG, katalogEintrag, DOWNLOAD_RE } = require('./katalog.cjs');
const { appsOrdner: standardAppsOrdner, pfadModul, lokalerPfadPruefen, istGewoehnlicheDatei } = require('./pfade.cjs');
const { appFinden, appsFinden, kandidatPruefen } = require('./finden.cjs');
const { registrierungSchreiben } = require('./registrierung.cjs');
const { deinstallationsEintraege } = require('./registry.cjs');
const { LINK_VERSION, linkBauen, mailtoBauen, aktionsSchema, aktionenVon } = require('./links.cjs');
const { absichtenAusArgv, dateienAusArgv } = require('./einzelinstanz.cjs');
const { protokollRegistrieren } = require('./protokoll.cjs');
const { istErhoeht, programmStarten, Freigaben } = require('./starten.cjs');

const FREIGABEN_DATEI = 'sphere-verbund.json';
const KANAELE = Object.freeze({
  liste: 'sphere-verbund:liste',
  starten: 'sphere-verbund:starten',
  installieren: 'sphere-verbund:installieren',
  senden: 'sphere-verbund:senden',
});
const ARTEN = ['installer', 'portable', 'ordner'];

const nein = (grund, meldung, extra = {}) => Object.freeze({ ok: false, grund, meldung, ...extra });

/**
 * Art und Programmdatei der eigenen App für den Verbund, aus detectMode() des Update-Kerns.
 * «portable» nur, wenn diese Instanz wirklich aus der portablen Hülle läuft (…\nsXXXX.tmp\app\, unpackDirName: true).
 * PORTABLE_EXECUTABLE_FILE wird sonst nur geerbt (eine portable App hat diese App gestartet): dann zählt der Deinstaller
 * neben der EXE (installiert) – oder die App meldet sich in dieser Sitzung nicht an.
 */
function eigeneInstallation(d, { execPath = process.execPath, uninstaller = null, plattform = process.platform, existiert = require('./fs.cjs').existsSync } = {}) {
  const m = pfadModul(plattform);
  if (!d || !ARTEN.includes(d.mode)) return Object.freeze({ art: null, exe: null, grund: 'keine gepackte Version' });
  if (d.mode === 'portable') {
    const dir = m.dirname(execPath);
    const huelle = m.basename(dir).toLowerCase() === 'app' && /^ns[A-Za-z0-9]+\.tmp$/i.test(m.basename(m.dirname(dir)));
    if (huelle && typeof d.target === 'string') return Object.freeze({ art: 'portable', exe: d.target, grund: null });
    if (uninstaller && existiert(m.join(dir, uninstaller))) return Object.freeze({ art: 'installer', exe: execPath, grund: 'PORTABLE_EXECUTABLE_FILE geerbt' });
    return Object.freeze({ art: null, exe: null, grund: 'PORTABLE_EXECUTABLE_FILE geerbt (nicht aus der portablen Hülle gestartet)' });
  }
  if (d.mode === 'ordner') return Object.freeze({ art: 'ordner', exe: m.join(d.dir, d.exeName), grund: null });
  return Object.freeze({ art: 'installer', exe: typeof d.target === 'string' ? d.target : execPath, grund: null });
}

/**
 * Rückfrage mit dem Electron-Dialog (Hauptprozess – die Oberfläche kann sie nicht fälschen).
 * Standard-Knopf ist «Abbrechen».
 */
function electronBestaetigung({ dialog, fenster = () => null }) {
  return async ({ name, exe, version, art }) => {
    const w = typeof fenster === 'function' ? fenster() : null;
    const artText = art === 'portable' ? 'Portable Version' : art === 'ordner' ? 'Ordner-Version' : 'Installierte Version';
    const optionen = {
      type: 'question',
      title: `${name} starten`,
      message: `${name} an diesem Ort starten?`,
      detail:
        `${exe}\n${artText}${version ? `, Version ${version}` : ''}\n\n` +
        'Diese Datei liegt nicht am üblichen Installationsort. Starte sie nur, wenn du sie selbst dort abgelegt hast. ' +
        'Für diesen Ort fragt Sphere nur einmal.',
      buttons: ['Starten', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const r = w ? await dialog.showMessageBox(w, optionen) : await dialog.showMessageBox(optionen);
    return !!r && r.response === 0;
  };
}

/**
 * Verbund einer App.
 * @param {object} o
 *   app          eigene Katalog-ID (z. B. 'zenit')
 *   version      eigene Version ('1.5.0')
 *   exe          eigene Programmdatei (portabel: PORTABLE_EXECUTABLE_FILE, sonst process.execPath)
 *   art          'installer' | 'portable' | 'ordner' | null (Entwicklung) – z. B. aus detectMode() des Update-Kerns
 *   datenOrdner  eigener Datenordner (bestätigte Orte: sphere-verbund.json)
 *   aktionen     Link-Aktionen, die diese App wirklich umsetzt (Standard: alle aus dem Schema)
 *   bestaetigen  async ({ app, name, exe, version, art }) => boolean – einmalige Rückfrage (electronBestaetigung)
 *   oeffneExtern async (url) – Download-Seite im Browser (shell.openExternal)
 *   log          (meldung, detail?) – Warnungen (nie Link-Inhalte)
 *   Tests: plattform, env, home, appsOrdner, deinstallation, istErhoeht, spawn, jetzt
 */
function createVerbund(o = {}) {
  const eigene = katalogEintrag(o.app);
  if (!eigene) throw new Error('createVerbund: «app» muss eine bekannte App sein');
  const plattform = o.plattform || process.platform;
  const env = o.env || process.env;
  const home = o.home || os.homedir();
  const ordner = o.appsOrdner || standardAppsOrdner({ env, plattform, home });
  const eigeneVersion = typeof o.version === 'string' ? o.version : null;
  const eigeneExe = typeof o.exe === 'string' ? o.exe : null;
  const eigeneArt = ARTEN.includes(o.art) ? o.art : null;
  const bekannte = aktionenVon(eigene.id);
  const aktionen = Array.isArray(o.aktionen) ? o.aktionen.filter((a) => bekannte.includes(a)) : bekannte;
  const bestaetigen = typeof o.bestaetigen === 'function' ? o.bestaetigen : async () => false;
  const oeffneExtern = typeof o.oeffneExtern === 'function' ? o.oeffneExtern : null;
  const deinstallation = typeof o.deinstallation === 'function' ? o.deinstallation : () => deinstallationsEintraege({ plattform, env });
  const erhoehtPruefen = typeof o.istErhoeht === 'function' ? o.istErhoeht : () => istErhoeht({ plattform, env });
  const spawn = o.spawn;
  const jetzt = typeof o.jetzt === 'function' ? o.jetzt : Date.now;
  const log = typeof o.log === 'function' ? o.log : () => {};
  const freigaben = new Freigaben({ datei: o.datenOrdner ? pfadModul(plattform).join(o.datenOrdner, FREIGABEN_DATEI) : null, plattform });

  let deinstCache = null;
  const deinstallationGecacht = () => {
    if (!deinstCache || jetzt() - deinstCache.zeit > 60000) {
      deinstCache = { zeit: jetzt(), promise: Promise.resolve().then(deinstallation).catch(() => []) };
    }
    return deinstCache.promise;
  };
  let listenCache = null;
  let erhoehtErgebnis = null; // true/false, erst nach erfolgreicher Prüfung
  const zuletztGestartet = new Map();
  const findenOptionen = () => ({ appsOrdner: ordner, deinstallation: deinstallationGecacht, plattform, env, home });

  /** Eine App suchen (Ergebnis von finden.cjs). */
  const finden = (id) => appFinden(id, findenOptionen());

  /** Alle Apps suchen (10 s zwischengespeichert). */
  function alleFinden({ neu = false } = {}) {
    if (neu || !listenCache || jetzt() - listenCache.zeit > 10000) listenCache = { zeit: jetzt(), promise: appsFinden(findenOptionen()) };
    return listenCache.promise;
  }

  /**
   * Einträge für die App-Leiste (ohne Pfade – die Oberfläche braucht keine).
   * zustand: 'aktuell' (diese App) | 'bereit' | 'bestaetigen' (anderer Ort, fragt einmal) | 'fehlt'
   */
  async function liste({ neu = false } = {}) {
    const funde = await alleFinden({ neu });
    const out = [];
    for (const e of KATALOG) {
      if (e.leiste === 'nie') continue;
      const f = funde.get(e.id);
      const aktuell = e.id === eigene.id;
      const installiert = aktuell || !!(f && f.installiert);
      if (e.leiste === 'installiert' && !installiert) continue;
      let zustand = 'fehlt';
      if (aktuell) zustand = 'aktuell';
      else if (installiert) zustand = f.standardort || freigaben.hat(e.id, f.exe) ? 'bereit' : 'bestaetigen';
      out.push(
        Object.freeze({
          id: e.id,
          name: e.name,
          beschreibung: e.beschreibung,
          gruppe: e.gruppe,
          taste: e.taste,
          farbe: e.farbe,
          zustand,
          version: aktuell ? eigeneVersion : installiert ? f.version : null,
          installierbar: !installiert && !!e.download,
        }),
      );
    }
    return out;
  }

  async function rechteOk() {
    if (erhoehtErgebnis === null) {
      try {
        erhoehtErgebnis = (await erhoehtPruefen()) === true;
      } catch (err) {
        log('Verbund: Rechte nicht prüfbar', err && err.message);
        return nein('rechte-unbekannt', 'Die Rechte dieser App liessen sich nicht prüfen – aus Sicherheitsgründen wird nichts gestartet.');
      }
    }
    if (erhoehtErgebnis) {
      return nein('erhoeht', 'Diese App läuft mit Administratorrechten. Von hier aus werden keine anderen Apps gestartet – bitte die App normal starten.');
    }
    return null;
  }

  /**
   * Startet bzw. wechselt zu einer App (läuft sie schon, holt sie sich selbst nach vorne).
   * argumente: nur intern (senden/mailVerfassen/oeffnenMit) – nie aus der Oberfläche.
   */
  async function starten(id, { argumente = [] } = {}) {
    const e = katalogEintrag(typeof id === 'string' ? id : '');
    if (!e) return nein('ungueltig', 'Unbekannte App');
    if (e.adminrechte) return nein('adminrechte', `${e.name} braucht Administratorrechte – bitte über das Startmenü öffnen.`);
    if (e.id === eigene.id) return argumente.length ? nein('eigene-app', 'Das ist diese App.') : Object.freeze({ ok: true, aktuell: true });
    const t = jetzt();
    const vorher = zuletztGestartet.get(e.id);
    if (!argumente.length && vorher !== undefined && t - vorher < 1500) return Object.freeze({ ok: true, doppelt: true });
    const rechte = await rechteOk();
    if (rechte) return rechte;
    const f = await finden(e.id);
    if (!f.installiert) return nein('nicht-installiert', `${e.name} ist auf diesem PC nicht installiert.`, { download: e.download });
    if (!f.standardort && !freigaben.hat(e.id, f.exe)) {
      let ja = false;
      try {
        ja = (await bestaetigen({ app: e.id, name: e.name, exe: f.exe, version: f.version, art: f.art })) === true;
      } catch {
        ja = false;
      }
      if (!ja) return nein('abgelehnt', `${e.name} wurde nicht gestartet.`);
      try {
        freigaben.merken(e.id, f.exe);
      } catch (err) {
        log('Verbund: Freigabe nicht gespeichert', err && err.message);
      }
      listenCache = null;
    }
    const k = kandidatPruefen(f.exe, e, { plattform }); // unmittelbar vor dem Start nochmals
    if (!k.ok) return nein('fehler', `${e.name} konnte nicht gestartet werden (${k.grund}).`);
    try {
      const pid = await programmStarten(k.exe, argumente, { spawn, env, plattform });
      zuletztGestartet.set(e.id, t);
      return Object.freeze({ ok: true, pid });
    } catch (err) {
      return nein('fehler', `${e.name} konnte nicht gestartet werden (${err && err.message}).`);
    }
  }

  /**
   * «Installieren»: mit Sphere Office (Office-Installer, geprüfte Downloads), wenn es da ist – es öffnet sich mit der App
   * vorausgewählt (--auswahl=<id>), installiert wird erst nach Klick. Sonst die Download-Seite aus dem Katalog im Browser.
   */
  async function installieren(id) {
    const e = katalogEintrag(typeof id === 'string' ? id : '');
    if (!e || !e.download || !DOWNLOAD_RE.test(e.download)) return nein('kein-download', 'Für diese App gibt es (noch) keine Download-Seite.');
    if (eigene.id !== 'sphere-office' && e.id !== 'sphere-office') {
      const so = await finden('sphere-office');
      if (so.installiert) {
        const r = await starten('sphere-office', { argumente: [`--auswahl=${e.id}`] });
        if (r.ok) return Object.freeze({ ok: true, ueber: 'sphere-office' });
        if (r.grund === 'abgelehnt' || r.grund === 'erhoeht' || r.grund === 'rechte-unbekannt') return r;
        // sonst (z. B. Startfehler): weiter mit der Download-Seite
      }
    }
    if (!oeffneExtern) return nein('fehler', 'Der Browser kann nicht geöffnet werden.');
    try {
      await oeffneExtern(e.download);
      return Object.freeze({ ok: true, url: e.download });
    } catch {
      return nein('fehler', 'Die Download-Seite konnte nicht geöffnet werden.');
    }
  }

  /**
   * Querverbindung: Link bauen und an die Ziel-App geben (sie öffnet einen vorausgefüllten Dialog).
   * Beispiel: senden('zenit', 'termin', { titel, beginn, notiz, teilnehmer, quelle: 'mail' })
   */
  async function senden(ziel, aktion, werte = {}) {
    const e = katalogEintrag(typeof ziel === 'string' ? ziel : '');
    const spec = e && aktionsSchema(e.id, aktion);
    if (!spec) return nein('ungueltig', `Unbekannte Aktion ${ziel}/${aktion}`);
    if (e.id === eigene.id) return nein('eigene-app', 'Link an diese App selbst – direkt in der App öffnen.');
    let link;
    try {
      link = linkBauen(e.id, aktion, werte);
    } catch (err) {
      return nein('ungueltig', err.message);
    }
    const f = await finden(e.id);
    if (!f.installiert) return nein('nicht-installiert', `${e.name} ist auf diesem PC nicht installiert.`, { download: e.download });
    const reg = f.quelle === 'registrierung' ? f.registrierung : null;
    const kann = reg ? reg.aktionen.includes(aktion) && (reg.links || 0) >= LINK_VERSION : spec.altKompatibel;
    if (!kann) return nein('zu-alt', `${e.name} unterstützt das noch nicht – bitte ${e.name} aktualisieren.`);
    return starten(e.id, { argumente: ['--', link] });
  }

  /** Neue E-Mail in Sphere Mail, vorausgefüllt (gesendet wird nur von Hand). */
  async function mailVerfassen(felder = {}) {
    if (eigene.id === 'mail') return nein('eigene-app', 'Das ist diese App.');
    let link;
    try {
      link = mailtoBauen(felder);
    } catch (err) {
      return nein('ungueltig', err.message);
    }
    return starten('mail', { argumente: ['--', link] });
  }

  /** Lokale Datei mit einer App öffnen (z. B. PDF in Folio) – wie ein Doppelklick im Explorer. */
  async function oeffnenMit(ziel, datei) {
    const e = katalogEintrag(typeof ziel === 'string' ? ziel : '');
    if (!e || !e.dateien.length) return nein('ungueltig', 'Diese App öffnet keine Dateien');
    const p = lokalerPfadPruefen(datei, { plattform, endungen: e.dateien });
    if (!p.ok) return nein('ungueltig', `Datei ungültig (${p.grund})`);
    if (!istGewoehnlicheDatei(p.pfad)) return nein('ungueltig', 'Datei nicht gefunden');
    if (e.id === eigene.id) return nein('eigene-app', 'Das ist diese App.');
    return starten(e.id, { argumente: ['--', p.pfad] });
  }

  /** Eigene Registrierung schreiben (bei jedem Start; nur gepackte Versionen). */
  function anmelden({ symbol = null } = {}) {
    if (!eigeneExe || !eigeneArt || !eigeneVersion) return Object.freeze({ geschrieben: false, grund: 'keine gepackte Version' });
    try {
      return registrierungSchreiben({ ordner, app: eigene.id, version: eigeneVersion, exe: eigeneExe, art: eigeneArt, aktionen, symbol, plattform });
    } catch (err) {
      log('Verbund: Anmeldung fehlgeschlagen', err && err.message);
      return Object.freeze({ geschrieben: false, grund: err && err.message });
    }
  }

  /** Link-Protokoll registrieren (Electron-app übergeben). */
  const protokoll = (electronApp) => protokollRegistrieren({ electronApp, app: eigene.id, exe: eigeneExe, art: eigeneArt, plattform });

  /** Geprüfte Absichten für diese App aus einer Befehlszeile. */
  const absichten = (argv) => absichtenAusArgv(argv, { app: eigene.id });

  /** Geprüfte Dateien für diese App aus einer Befehlszeile (nur Apps mit Dateiendungen im Katalog). */
  const dateien = (argv) => (eigene.dateien.length ? dateienAusArgv(argv, { endungen: eigene.dateien, plattform }) : []);

  /** IPC-Handler für die App-Leiste. senden: true erlaubt der Oberfläche Querverbindungen (Ziel fragt immer nach). */
  function ipc({ senden: mitSenden = false } = {}) {
    const h = {
      [KANAELE.liste]: () => liste(),
      [KANAELE.starten]: (id) => starten(typeof id === 'string' ? id : ''),
      [KANAELE.installieren]: (id) => installieren(typeof id === 'string' ? id : ''),
    };
    if (mitSenden) {
      h[KANAELE.senden] = (ziel, aktion, werte) => {
        if (!werte || typeof werte !== 'object' || Array.isArray(werte)) return nein('ungueltig', 'Werte fehlen');
        return senden(ziel, aktion, werte);
      };
    }
    return h;
  }

  /** IPC-Handler bei ipcMain eintragen. erlaubt(event): eigene Prüfung des Absenders (empfohlen). */
  function ipcEinrichten(ipcMain, { erlaubt = null, senden: mitSenden = false } = {}) {
    const h = ipc({ senden: mitSenden });
    for (const [kanal, fn] of Object.entries(h)) {
      ipcMain.handle(kanal, async (event, ...args) => {
        if (erlaubt && !erlaubt(event)) throw new Error('Nicht erlaubt');
        return fn(...args);
      });
    }
    return () => {
      for (const kanal of Object.keys(h)) ipcMain.removeHandler(kanal);
    };
  }

  return Object.freeze({
    app: eigene.id,
    appsOrdner: ordner,
    freigaben,
    finden,
    alleFinden,
    liste,
    starten,
    installieren,
    senden,
    mailVerfassen,
    oeffnenMit,
    anmelden,
    protokoll,
    absichten,
    dateien,
    ipc,
    ipcEinrichten,
  });
}

module.exports = { createVerbund, electronBestaetigung, eigeneInstallation, KANAELE, FREIGABEN_DATEI };
