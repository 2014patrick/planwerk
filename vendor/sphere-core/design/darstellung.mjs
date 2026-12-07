// Personalisierung der Sphere-Apps (Design 1.2.1). ERZEUGT aus design/tokens.cjs – nicht von Hand ändern:
//   node design/build.mjs
// Akzentfarbe und Dichte wirken über <html data-akzent="…" data-dichte="…"> (CSS in tokens.css), die Grösse
// setzt die App als Zoom ihres Fensters (webContents.setZoomFactor(groesse / 100)).
// Fensterknöpfe von Windows (Window Controls Overlay) zoomen nicht mit: Höhe im Hauptprozess mit
// titelleisteHoehe(basis, darstellung) setzen, Platz rechts in CSS mit calc(<px> / var(--sph-zoom, 1)) freihalten
// (darstellungAnwenden setzt --sph-zoom). Sonst ragen die Knöpfe bei 80/90 % in die Leiste darunter und über Inhalt.

export const AKZENTE = Object.freeze([{"id":"blau","name":"Blau","hell":"#2C5BD0","dunkel":"#7EA2F5"},{"id":"ozean","name":"Ozean","hell":"#1D6AA5","dunkel":"#7DBDEB"},{"id":"petrol","name":"Petrol","hell":"#0E6F7B","dunkel":"#5CC4D0"},{"id":"gruen","name":"Grün","hell":"#2E7A47","dunkel":"#6CC58C"},{"id":"violett","name":"Violett","hell":"#6A4BC4","dunkel":"#B3A1F5"},{"id":"beere","name":"Beere","hell":"#A33B73","dunkel":"#F18FC2"},{"id":"koralle","name":"Koralle","hell":"#B8452F","dunkel":"#F49C84"},{"id":"kupfer","name":"Kupfer","hell":"#A0520F","dunkel":"#F0A764"},{"id":"gold","name":"Gold","hell":"#C9861A","dunkel":"#E8A530"},{"id":"graphit","name":"Graphit","hell":"#4A5563","dunkel":"#B5BFCA"}].map((a) => Object.freeze(a)));
export const DICHTEN = Object.freeze([{"id":"kompakt","name":"Kompakt"},{"id":"normal","name":"Normal"},{"id":"luftig","name":"Luftig"}].map((d) => Object.freeze(d)));
export const GROESSEN = Object.freeze([80,90,100,110,125,150]);
export const STANDARD = Object.freeze({ akzent: '', dichte: 'normal', groesse: 100 });

/** Gespeicherte Darstellung prüfen: unbekannte Werte → Standard. */
export function darstellungPruefen(x) {
  const d = x && typeof x === 'object' ? x : {};
  return {
    akzent: typeof d.akzent === 'string' && AKZENTE.some((a) => a.id === d.akzent) ? d.akzent : '',
    dichte: typeof d.dichte === 'string' && DICHTEN.some((x) => x.id === d.dichte) ? d.dichte : 'normal',
    groesse: GROESSEN.includes(Number(d.groesse)) ? Number(d.groesse) : 100,
  };
}

/**
 * Akzent und Dichte auf ein Element setzen (normal <html>); leere Werte entfernen das Attribut. Setzt dazu
 * --sph-zoom (Grösse / 100) für Masse in Bildschirmpunkten, z. B. den Platz für die Fensterknöpfe.
 */
export function darstellungAnwenden(el, x) {
  const d = darstellungPruefen(x);
  if (!el || !el.dataset) return d;
  if (d.akzent) el.dataset.akzent = d.akzent;
  else delete el.dataset.akzent;
  if (d.dichte !== 'normal') el.dataset.dichte = d.dichte;
  else delete el.dataset.dichte;
  if (el.style && typeof el.style.setProperty === 'function') el.style.setProperty('--sph-zoom', String(d.groesse / 100));
  return d;
}

/** Zoom-Faktor des Fensters für die gewählte Grösse. */
export function zoomFaktor(x) {
  return darstellungPruefen(x).groesse / 100;
}

/**
 * Höhe der Fensterknöpfe (titleBarOverlay, Bildschirmpunkte) zur Titelleiste der App: basis = Höhe der Leiste in
 * CSS-Pixeln bei 100 %. Die Leiste zoomt mit, die Knöpfe nicht – darum mitrechnen.
 */
export function titelleisteHoehe(basis, x) {
  const b = Number(basis);
  if (!Number.isFinite(b) || b <= 0 || b > 200) throw new TypeError('titelleisteHoehe: basis 1–200');
  return Math.round(b * zoomFaktor(x));
}
