// App-Leiste der Sphere-Apps – Knopf mit allen Sphere-Apps (wie das Kachelmenü bei Microsoft 365).
// Ohne Framework: als Klasse (AppLeiste) oder als Web Component (<sphere-app-leiste>). Stil: app-leiste.css.
//
//   import { AppLeiste } from '…/ui/app-leiste/app-leiste.js';
//   const leiste = new AppLeiste({ app: 'zenit', quelle: window.sphereVerbund, thema: 'dunkel' });
//   topbar.prepend(leiste.element);
//
// quelle: { liste(), starten(id), installieren(id) } – im Hauptprozess createVerbund().ipc(), im Preload weitergereicht.
// Die Oberfläche bekommt keine Pfade und kann nur Katalog-IDs starten; Rückfragen zeigt der Hauptprozess.
// CSP: keine Inline-Styles, kein innerHTML, Symbole als data:-URL (img-src data: nötig).
//
// Tastatur: Alt+A und Alt+1 … 9 überall. Solange der Fokus in der offenen Leiste ist, gehören ihr die Tasten (Zeichen,
// Pfeile, Enter, Esc, Tab, Entf …): sie gehen nicht an die App (window, Capture-Phase, stopImmediatePropagation –
// auch keyup/keypress derselben Taste). Strg/Alt/Win-Kombinationen und F-Tasten gehen immer an die App.

import { SYMBOLE } from './symbole.js';
import {
  eintraegePruefen,
  gruppieren,
  tasteAuswerten,
  leisteBehaeltTaste,
  navigation,
  typAhead,
  kachelBeschriftung,
  kachelAktion,
  ersatzBuchstabe,
  feldLage,
} from './logik.js';

export const APP_LEISTE_VERSION = '1.1.0';
const SVG_NS = 'http://www.w3.org/2000/svg';
const THEMEN = ['dunkel', 'hell', 'auto', 'design'];

function el(doc, tag, klasse, attrs = {}) {
  const e = doc.createElement(tag);
  if (klasse) e.className = klasse;
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  return e;
}

/** Kachelmenü-Symbol (3 × 3 Punkte). */
function waffel(doc) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'sal-waffel');
  for (const y of [3, 8, 13]) {
    for (const x of [3, 8, 13]) {
      const c = doc.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', String(x));
      c.setAttribute('cy', String(y));
      c.setAttribute('r', '1.55');
      svg.append(c);
    }
  }
  return svg;
}

export class AppLeiste {
  /**
   * @param {object} o
   * @param {string} [o.app]            eigene Katalog-ID (wird als «geöffnet» markiert)
   * @param {object} [o.quelle]         { liste, starten, installieren }
   * @param {'dunkel'|'hell'|'auto'|'design'} [o.thema]  design: Farben der Design-Grundlage (design/tokens.css)
   * @param {boolean} [o.tastenkuerzel] Alt+A und Alt+1 … 9 (Standard: an)
   */
  constructor({ app = null, quelle = null, thema = 'dunkel', tastenkuerzel = true, dokument = globalThis.document, fenster = globalThis.window } = {}) {
    this.d = dokument;
    this.w = fenster;
    this.app = app;
    this._quelle = quelle;
    this.tastenkuerzel = tastenkuerzel !== false;
    this.eintraege = null;
    this.laedt = null;
    this.beschaeftigt = new Set();
    this.fokusId = null;
    this.zerstoert = false;
    this._geschluckt = new Set(); // e.code der Tasten, deren keydown die Leiste behalten hat (keyup/keypress folgen)
    this.popover = typeof this.w.HTMLElement === 'function' && Object.prototype.hasOwnProperty.call(this.w.HTMLElement.prototype, 'popover');

    const d = this.d;
    this.element = el(d, 'div', 'sal');
    this.thema = thema;

    this.knopf = el(d, 'button', 'sal-knopf', {
      type: 'button',
      'aria-label': 'Sphere-Apps',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-keyshortcuts': 'Alt+A',
      title: 'Sphere-Apps (Alt+A)',
    });
    this.knopf.append(waffel(d));

    this.feld = el(d, 'div', 'sal-feld', { role: 'dialog', 'aria-label': 'Sphere-Apps', tabindex: '-1' });
    const kopf = el(d, 'div', 'sal-kopf');
    const titel = el(d, 'span', 'sal-titel');
    titel.textContent = 'Sphere-Apps';
    const kbd = el(d, 'kbd', 'sal-kbd', { 'aria-hidden': 'true' });
    kbd.textContent = 'Alt+A';
    kopf.append(titel, kbd);
    this.inhalt = el(d, 'div', 'sal-inhalt');
    this.meldung = el(d, 'div', 'sal-meldung', { role: 'status', 'aria-live': 'polite' });
    this.fuss = el(d, 'div', 'sal-fuss', { 'aria-hidden': 'true' });
    const k1 = el(d, 'kbd', 'sal-kbd');
    k1.textContent = 'Alt+1';
    const k2 = el(d, 'kbd', 'sal-kbd');
    k2.textContent = 'Alt+9';
    const t1 = d.createTextNode(' bis ');
    const t2 = d.createTextNode(' wechselt direkt');
    this.fuss.append(k1, t1, k2, t2);
    this.feld.append(kopf, this.inhalt, this.meldung, this.fuss);
    this.element.append(this.knopf, this.feld);

    if (this.popover) {
      this.feld.popover = 'auto';
      this.knopf.popoverTargetElement = this.feld;
      this.knopf.popoverTargetAction = 'toggle';
      this.feld.addEventListener('beforetoggle', (e) => {
        if (e.newState === 'open') this._vorOeffnen();
      });
      this.feld.addEventListener('toggle', (e) => (e.newState === 'open' ? this._nachOeffnen() : this._nachSchliessen()));
    } else {
      this.feld.hidden = true;
      this.knopf.addEventListener('click', () => this.umschalten());
      this._aussen = (e) => {
        if (this.offen && !this.element.contains(e.target)) this.schliessen();
      };
      this.d.addEventListener('pointerdown', this._aussen, true);
    }

    this.inhalt.addEventListener('click', (e) => {
      const k = e.target && e.target.closest ? e.target.closest('.sal-app') : null;
      // Umschalt+Klick (auch Umschalt+Enter): eigenes Fenster statt Wechsel im gleichen Fenster
      if (k && this.inhalt.contains(k)) this.aktivieren(k.dataset.id, { eigenesFenster: !!e.shiftKey });
    });
    // Rückfall, falls die Leiste in einem geschlossenen Shadow-DOM steckt (dann sieht window das Ziel nicht):
    // Navigation hier, Taste nicht weiter nach aussen.
    this.feld.addEventListener('keydown', (e) => {
      if (!leisteBehaeltTaste(e, { ort: 'feld' })) return;
      this._feldTaste(e);
      this._behalten(e, false);
    });
    this.feld.addEventListener('focusout', (e) => {
      if (this.offen && e.relatedTarget && !this.element.contains(e.relatedTarget)) this.schliessen();
    });
    // window, Capture-Phase: vor allen Tasten-Handlern der App, die danach registriert werden (das ist der Normalfall)
    this._tasten = (e) => this._globaleTaste(e);
    this._tastenLos = (e) => this._tasteLos(e);
    this._vergessen = () => this._geschluckt.clear();
    this.w.addEventListener('keydown', this._tasten, true);
    this.w.addEventListener('keyup', this._tastenLos, true);
    this.w.addEventListener('keypress', this._tastenLos, true);
    this.w.addEventListener('blur', this._vergessen);
    this._groesse = () => {
      if (this.offen) this._positionieren();
    };
    this.w.addEventListener('resize', this._groesse);

    this._zeichnen();
    // Liste früh laden, damit Alt+1 … 9 sofort wirkt
    if (this._quelle) Promise.resolve().then(() => this.laden()).catch(() => {});
  }

  get quelle() {
    return this._quelle;
  }

  set quelle(q) {
    this._quelle = q || null;
    if (this._quelle) this.laden().catch(() => {});
  }

  get thema() {
    return this.element.dataset.thema;
  }

  set thema(t) {
    this.element.dataset.thema = THEMEN.includes(t) ? t : 'dunkel';
  }

  get offen() {
    if (this.popover) {
      try {
        return this.feld.matches(':popover-open');
      } catch {
        return false;
      }
    }
    return !this.feld.hidden;
  }

  oeffnen(fokusId = null) {
    if (this.zerstoert) return;
    if (fokusId) this.fokusId = fokusId;
    if (this.offen) {
      if (fokusId) this._fokus(fokusId);
      return;
    }
    if (this.popover) {
      if (!this.element.isConnected) return;
      this.feld.showPopover();
    } else {
      this._vorOeffnen();
      this.feld.hidden = false;
      this._nachOeffnen();
    }
  }

  schliessen() {
    if (!this.offen) return;
    if (this.popover) this.feld.hidePopover();
    else {
      this.feld.hidden = true;
      this._nachSchliessen();
    }
  }

  umschalten() {
    if (this.offen) this.schliessen();
    else this.oeffnen();
  }

  /** Liste neu laden (z. B. nach einer Installation). */
  laden() {
    if (!this._quelle || typeof this._quelle.liste !== 'function') return Promise.resolve(this.eintraege || []);
    if (this.laedt) return this.laedt;
    this.laedt = Promise.resolve()
      .then(() => this._quelle.liste())
      .then((liste) => {
        this.eintraege = eintraegePruefen(liste);
        this._zeichnen();
        return this.eintraege;
      })
      .catch(() => {
        if (!this.eintraege) {
          this.eintraege = [];
          this._zeichnen();
        }
        this._melden('Die Apps konnten nicht gesucht werden.', true);
        return this.eintraege;
      })
      .finally(() => {
        this.laedt = null;
      });
    return this.laedt;
  }

  /** Klick auf eine Kachel (oder Alt+Ziffer). eigenesFenster: Umschalt+Klick – nicht im gleichen Fenster wechseln. */
  async aktivieren(id, { eigenesFenster = false } = {}) {
    const e = (this.eintraege || []).find((x) => x.id === id);
    const aktion = kachelAktion(e);
    if (aktion === 'schliessen') return this.schliessen();
    if (aktion === 'nichts' || this.beschaeftigt.has(id)) return;
    if (!this._quelle) return this._melden('Keine Verbindung zu den Sphere-Apps.', true);
    this.beschaeftigt.add(id);
    this._kachelZustand(id);
    try {
      if (aktion === 'installieren') {
        const r = await this._quelle.installieren(id);
        if (r && r.ok) this._melden(r.ueber === 'sphere-office' ? `Sphere Office geöffnet – ${e.name} ist ausgewählt.` : `Download-Seite für ${e.name} geöffnet.`);
        else this._melden((r && r.meldung) || 'Die Download-Seite konnte nicht geöffnet werden.', true);
      } else {
        this._melden(`${e.name} wird geöffnet …`);
        const r = eigenesFenster ? await this._quelle.starten(id, { eigenesFenster: true }) : await this._quelle.starten(id);
        if (r && r.ok) {
          this._melden('');
          this.schliessen();
        } else {
          this._melden((r && r.meldung) || `${e.name} konnte nicht geöffnet werden.`, true);
          if (!this.offen) this.oeffnen(id);
          if (r && r.grund === 'nicht-installiert') this.laden().catch(() => {});
        }
      }
    } catch {
      this._melden(`${e.name} konnte nicht geöffnet werden.`, true);
      if (!this.offen) this.oeffnen(id);
    } finally {
      this.beschaeftigt.delete(id);
      this._kachelZustand(id);
    }
  }

  /** Alt+Ziffer */
  async taste(n) {
    const liste = this.eintraege || (await this.laden());
    const e = liste.find((x) => x.taste === n);
    if (!e) return this.oeffnen();
    if (e.zustand === 'aktuell') return this.schliessen();
    if (e.zustand === 'fehlt') return this.oeffnen(e.id);
    return this.aktivieren(e.id);
  }

  zerstoeren() {
    if (this.zerstoert) return;
    this.zerstoert = true;
    try {
      this.schliessen();
    } catch {
      /* egal */
    }
    this.w.removeEventListener('keydown', this._tasten, true);
    this.w.removeEventListener('keyup', this._tastenLos, true);
    this.w.removeEventListener('keypress', this._tastenLos, true);
    this.w.removeEventListener('blur', this._vergessen);
    this.w.removeEventListener('resize', this._groesse);
    if (this._aussen) this.d.removeEventListener('pointerdown', this._aussen, true);
    this.element.remove();
  }

  // ------------------------------------------------------------------------------------------- intern --
  _globaleTaste(e) {
    if (this.zerstoert || !this.element.isConnected) return;
    if (e.repeat && (e.altKey || e.ctrlKey || e.metaKey) && this._geschluckt.has(e.code)) {
      // gehaltenes Alt+A / Alt+Ziffer: nicht nochmals auslösen, aber auch nicht an die App
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (this.tastenkuerzel) {
      const a = tasteAuswerten(e);
      if (a) {
        this._behalten(e, true);
        if (a.typ === 'leiste') this.umschalten();
        else this.taste(a.taste);
        return;
      }
    }
    const offen = this.offen;
    if (offen && this._enthaelt(e, this.feld)) {
      if (!leisteBehaeltTaste(e, { ort: 'feld' })) return this._freigeben(e);
      this._feldTaste(e); // Pfeile, Pos1/Ende, Tipp-Suche, Esc ohne Popover; Enter/Leertaste/Tab/Esc bleiben Browser-Standard
      this._behalten(e, false);
      return;
    }
    if (this._enthaelt(e, this.knopf)) {
      if (!leisteBehaeltTaste(e, { ort: 'knopf', offen })) return this._freigeben(e);
      if (offen && /^(Arrow|Home$|End$)/.test(e.key)) {
        e.preventDefault();
        const z = this._startId();
        if (z) this._fokus(z); // vom Knopf ins offene Feld
      } else if (offen && !this.popover && (e.key === 'Escape' || e.key === 'Esc')) {
        e.preventDefault();
        this.schliessen();
      }
      this._behalten(e, false);
      return;
    }
    this._freigeben(e);
  }

  /** keyup/keypress: gehört zu einer Taste, deren keydown die Leiste behalten hat → auch nicht an die App. */
  _tasteLos(e) {
    const code = typeof e.code === 'string' ? e.code : '';
    if (!code || !this._geschluckt.has(code)) return;
    if (e.type === 'keyup') this._geschluckt.delete(code);
    e.stopImmediatePropagation();
  }

  /** Taste gehört der Leiste: nicht an die App (auch keine Handler, die nach der Leiste auf window registriert sind). */
  _behalten(e, standardVerhindern) {
    if (standardVerhindern) e.preventDefault();
    e.stopImmediatePropagation();
    if (typeof e.code === 'string' && e.code) this._geschluckt.add(e.code);
  }

  /** Taste gehört der App (z. B. Fokus inzwischen ausserhalb): keyup/keypress dieser Taste nicht mehr abfangen. */
  _freigeben(e) {
    if (typeof e.code === 'string' && e.code) this._geschluckt.delete(e.code);
  }

  /** Liegt das Ziel der Taste in knoten? (composedPath: auch in einem offenen Shadow-DOM) */
  _enthaelt(e, knoten) {
    const pfad = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (pfad.length) return pfad.includes(knoten);
    return !!e.target && typeof knoten.contains === 'function' && e.target instanceof this.w.Node && knoten.contains(e.target);
  }

  _startId() {
    if (this.fokusId) return this.fokusId;
    const l = this.eintraege || [];
    return (l.find((x) => x.zustand === 'aktuell') || l[0] || {}).id || null;
  }

  _feldTaste(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (!this.popover && e.key === 'Escape') {
      e.preventDefault();
      this.schliessen();
      return;
    }
    const kacheln = this._kacheln();
    if (!kacheln.length) return;
    const aktuell = kacheln.indexOf(this.d.activeElement);
    const richtung = { ArrowLeft: 'links', ArrowRight: 'rechts', ArrowUp: 'oben', ArrowDown: 'unten', Home: 'anfang', End: 'ende' }[e.key];
    let ziel = -1;
    if (richtung) {
      const laengen = [...this.inhalt.querySelectorAll('.sal-raster')].map((r) => r.querySelectorAll('.sal-app').length);
      ziel = navigation(laengen, this._spalten(), aktuell < 0 ? 0 : aktuell, aktuell < 0 ? 'anfang' : richtung);
    } else if (e.key.length === 1 && !e.shiftKey && e.key !== ' ') {
      ziel = typAhead(this._flach(), aktuell, e.key);
    }
    if (ziel >= 0) {
      e.preventDefault();
      this._fokus(kacheln[ziel].dataset.id);
    }
  }

  _vorOeffnen() {
    this.knopf.setAttribute('aria-expanded', 'true');
    this.element.classList.add('sal-offen');
    this._melden('');
    this._zeichnen();
    this._positionieren();
  }

  _nachOeffnen() {
    this._positionieren();
    const ziel = this.fokusId || (this.eintraege && (this.eintraege.find((x) => x.zustand === 'aktuell') || this.eintraege[0] || {}).id);
    if (ziel) this._fokus(ziel);
    else this.feld.focus({ preventScroll: true });
    this.laden().then(() => {
      if (this.offen && !this.feld.contains(this.d.activeElement)) {
        const z = this.fokusId || (this.eintraege.find((x) => x.zustand === 'aktuell') || this.eintraege[0] || {}).id;
        if (z) this._fokus(z);
      }
      this._positionieren();
    });
  }

  _nachSchliessen() {
    this.knopf.setAttribute('aria-expanded', 'false');
    this.element.classList.remove('sal-offen');
    this.fokusId = null;
    const a = this.d.activeElement;
    if (!a || a === this.d.body || this.feld.contains(a)) this.knopf.focus({ preventScroll: true });
  }

  _positionieren() {
    const r = this.knopf.getBoundingClientRect();
    const rand = this.feld.offsetHeight - this.feld.clientHeight; // Rahmen oben + unten
    const lage = feldLage(
      { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      { breite: this.feld.offsetWidth || 352, hoehe: this.feld.scrollHeight ? this.feld.scrollHeight + Math.max(0, rand) : 420 },
      { breite: this.w.innerWidth, hoehe: this.w.innerHeight },
    );
    this.feld.style.setProperty('--sal-links', `${lage.links}px`);
    this.feld.style.setProperty('--sal-oben', `${lage.oben}px`);
    if (lage.maxHoehe) this.feld.style.setProperty('--sal-max-hoehe', `${lage.maxHoehe}px`);
    else this.feld.style.removeProperty('--sal-max-hoehe');
  }

  _spalten() {
    const r = this.inhalt.querySelector('.sal-raster');
    if (!r) return 3;
    const n = this.w.getComputedStyle(r).gridTemplateColumns.split(' ').filter(Boolean).length;
    return n > 0 ? n : 3;
  }

  _kacheln() {
    return [...this.inhalt.querySelectorAll('.sal-app')];
  }

  _flach() {
    return gruppieren(this.eintraege || []).flatMap((g) => g.eintraege);
  }

  _fokus(id) {
    this.fokusId = id;
    let getroffen = null;
    for (const k of this._kacheln()) {
      const ja = k.dataset.id === id;
      k.tabIndex = ja ? 0 : -1;
      if (ja) getroffen = k;
    }
    if (getroffen) getroffen.focus({ preventScroll: false });
  }

  _melden(text, fehler = false) {
    this.meldung.textContent = text || '';
    if (fehler && text) this.meldung.dataset.fehler = '1';
    else delete this.meldung.dataset.fehler;
  }

  _kachelZustand(id) {
    for (const k of this._kacheln()) {
      if (k.dataset.id !== id) continue;
      if (this.beschaeftigt.has(id)) k.setAttribute('aria-busy', 'true');
      else k.removeAttribute('aria-busy');
    }
  }

  _zeichnen() {
    const d = this.d;
    const hatteFokus = this.feld.contains(d.activeElement) ? d.activeElement.dataset && d.activeElement.dataset.id : null;
    this.inhalt.replaceChildren();
    if (this.eintraege === null) {
      const p = el(d, 'p', 'sal-leer');
      p.textContent = 'Apps werden gesucht …';
      this.inhalt.append(p);
      return;
    }
    if (!this.eintraege.length) {
      const p = el(d, 'p', 'sal-leer');
      p.textContent = 'Keine Sphere-Apps gefunden.';
      this.inhalt.append(p);
      return;
    }
    for (const g of gruppieren(this.eintraege)) {
      const kopfId = `sal-g-${g.id}-${Math.random().toString(36).slice(2, 8)}`;
      const titel = el(d, 'div', 'sal-gruppe', { id: kopfId });
      titel.textContent = g.titel;
      const raster = el(d, 'div', 'sal-raster', { role: 'group', 'aria-labelledby': kopfId });
      for (const e of g.eintraege) raster.append(this._kachel(e));
      this.inhalt.append(titel, raster);
    }
    const ziel = hatteFokus || this.fokusId;
    if (ziel && this.offen) this._fokus(ziel);
    else {
      const k = this._kacheln();
      const start = k.find((x) => x.dataset.id === this.fokusId) || k.find((x) => x.dataset.zustand === 'aktuell') || k[0];
      if (start) start.tabIndex = 0;
    }
  }

  _kachel(e) {
    const d = this.d;
    const k = el(d, 'button', 'sal-app', {
      type: 'button',
      'data-id': e.id,
      'data-zustand': e.zustand,
      'aria-label': kachelBeschriftung(e),
      'aria-keyshortcuts': e.taste ? `Alt+${e.taste}` : null,
      'aria-current': e.zustand === 'aktuell' ? 'true' : null,
      title:
        e.zustand === 'fehlt'
          ? null
          : `${e.name}${e.version ? ` ${e.version}` : ''}${e.zustand === 'aktuell' ? '' : ' – Umschalt+Klick: eigenes Fenster'}`,
      tabindex: '-1',
    });
    k.style.setProperty('--sal-app-farbe', e.farbe);
    const sym = el(d, 'span', 'sal-symbol', { 'aria-hidden': 'true' });
    const quelle = Object.prototype.hasOwnProperty.call(SYMBOLE, e.id) ? SYMBOLE[e.id] : null;
    if (quelle) {
      const img = el(d, 'img', null, { alt: '', draggable: 'false', width: '40', height: '40', decoding: 'async' });
      img.src = quelle;
      sym.append(img);
    } else {
      const ersatz = el(d, 'span', 'sal-ersatz');
      ersatz.textContent = ersatzBuchstabe(e.name);
      sym.append(ersatz);
    }
    const name = el(d, 'span', 'sal-name');
    name.textContent = e.name;
    k.append(sym, name);
    if (e.zustand === 'fehlt') {
      const inst = el(d, 'span', 'sal-installieren');
      inst.textContent = e.installierbar ? 'Installieren' : 'Nicht installiert';
      k.append(inst);
    } else {
      const unter = el(d, 'span', 'sal-unter');
      unter.textContent = e.zustand === 'aktuell' ? 'Geöffnet' : e.beschreibung;
      k.append(unter);
    }
    if (e.taste) {
      const t = el(d, 'span', 'sal-taste', { 'aria-hidden': 'true' });
      t.textContent = String(e.taste);
      k.append(t);
    }
    if (e.zustand === 'aktuell') k.append(el(d, 'span', 'sal-punkt', { 'aria-hidden': 'true' }));
    return k;
  }
}

/**
 * Registriert <sphere-app-leiste app="zenit" thema="dunkel"> (Eigenschaft quelle = { liste, starten, installieren }).
 * Attribut tastenkuerzel="aus" schaltet Alt+A / Alt+1 … 9 ab.
 */
export function defineAppLeiste(name = 'sphere-app-leiste', registry = globalThis.customElements) {
  const vorhanden = registry.get(name);
  if (vorhanden) return vorhanden;
  class SphereAppLeiste extends globalThis.HTMLElement {
    static get observedAttributes() {
      return ['thema', 'tastenkuerzel'];
    }

    connectedCallback() {
      if (this.leiste) return;
      this.leiste = new AppLeiste({
        app: this.getAttribute('app'),
        thema: this.getAttribute('thema') || 'dunkel',
        tastenkuerzel: this.getAttribute('tastenkuerzel') !== 'aus',
        quelle: this._quelle || null,
        dokument: this.ownerDocument,
        fenster: this.ownerDocument.defaultView,
      });
      this.append(this.leiste.element);
    }

    disconnectedCallback() {
      if (this.leiste) {
        this.leiste.zerstoeren();
        this.leiste = null;
      }
    }

    attributeChangedCallback(attr, _alt, neu) {
      if (!this.leiste) return;
      if (attr === 'thema') this.leiste.thema = neu || 'dunkel';
      if (attr === 'tastenkuerzel') this.leiste.tastenkuerzel = neu !== 'aus';
    }

    get quelle() {
      return this._quelle || null;
    }

    set quelle(q) {
      this._quelle = q || null;
      if (this.leiste) this.leiste.quelle = this._quelle;
    }

    oeffnen() {
      if (this.leiste) this.leiste.oeffnen();
    }

    schliessen() {
      if (this.leiste) this.leiste.schliessen();
    }

    aktualisieren() {
      return this.leiste ? this.leiste.laden() : Promise.resolve([]);
    }
  }
  registry.define(name, SphereAppLeiste);
  return SphereAppLeiste;
}
