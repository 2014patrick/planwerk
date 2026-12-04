'use strict';
// Design-Grundlage der Sphere-Apps (Quelle aller Werte). Aus dieser Datei entsteht tokens.css:
//   node design/build.mjs          (schreibt tokens.css neu – nie von Hand ändern)
//
// Herkunft: das heutige Aussehen von Zenit (Grundlage «Sphere»: dunkel, Stahlblau, ruhig), Mail (gleiche
// Schiefer-Töne, eigenes Blau) und Planwerk (warmes Dunkel, Gold). Abweichungen von den Apps nur dort, wo Text
// sonst zu schwach lesbar war (WCAG AA 4.5:1): Text-3, Warn-/OK-/Fehlerfarbe hell, Planwerk hell (dunkle Schrift
// auf Gold, dunkleres Gold für Text). Siehe docs/kern.md.
//
// Benutzung: <html data-theme="dark|light" data-app="zenit|mail|planwerk"> (ohne data-theme: wie Windows),
// dazu tokens.css und optional sphere.css (Bausteine). Im Hauptprozess: windowColors(theme, app) für
// BrowserWindow (backgroundColor, titleBarOverlay), damit beim Öffnen nichts weiss aufblitzt.

const PREFIX = '--sph-';

/** Werte unabhängig von hell/dunkel. */
const BASE = Object.freeze({
  font: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif',
  'font-display': '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  'font-mono': '"Cascadia Mono", Consolas, ui-monospace, monospace',
  'text-2xs': '11px',
  'text-xs': '12px',
  'text-sm': '12.5px',
  'text-md': '13.5px',
  'text-lg': '15px',
  'text-xl': '17px',
  'text-2xl': '22px',
  'text-3xl': '26px',
  leading: '1.45',
  'leading-tight': '1.25',
  'weight-normal': '400',
  'weight-medium': '500',
  'weight-semibold': '600',
  'weight-bold': '700',
  'tracking-caps': '.1em',
  'tracking-wordmark': '.34em',
  // Abstände: space-N = N × 2 px
  'space-1': '2px',
  'space-2': '4px',
  'space-3': '6px',
  'space-4': '8px',
  'space-5': '10px',
  'space-6': '12px',
  'space-7': '14px',
  'space-8': '16px',
  'space-9': '18px',
  'space-10': '20px',
  'space-12': '24px',
  'space-16': '32px',
  'space-20': '40px',
  'radius-xs': '5px',
  'radius-sm': '7px',
  'radius-md': '8px',
  'radius-lg': '10px',
  'radius-xl': '14px',
  'radius-pill': '999px',
  'control-sm': '28px',
  'control-md': '32px',
  'control-lg': '40px',
  'input-h': '34px',
  'topbar-h': '48px',
  'sidebar-w': '268px',
  ease: 'cubic-bezier(.2, .7, .2, 1)',
  'duration-fast': '120ms',
  duration: '160ms',
  'duration-slow': '220ms',
  'z-popover': '40',
  'z-overlay': '50',
  'z-toast': '60',
});

/** Kühle Farbwelt (Zenit, Mail, Standard). Alle Schlüssel müssen in beiden Themen vorkommen. */
const COOL = Object.freeze({
  light: Object.freeze({
    bg: '#F4F6F9',
    'bg-2': '#EEF1F5',
    surface: '#FFFFFF',
    'surface-2': '#F7F9FB',
    'surface-3': '#EDF1F5',
    border: '#E1E6EC',
    'border-2': '#D3DAE2',
    text: '#141A20',
    'text-2': '#4A5663',
    'text-3': '#646F7B',
    hover: 'rgba(20, 40, 60, .055)',
    danger: '#C43C43',
    'danger-soft': 'rgba(196, 60, 67, .09)',
    warn: '#8D6720',
    'warn-soft': 'rgba(178, 130, 41, .13)',
    ok: '#297C55',
    'ok-soft': 'rgba(41, 124, 85, .10)',
    overlay: 'rgba(20, 26, 32, .38)',
    shadow: '0 18px 50px rgba(20, 30, 45, .16), 0 2px 6px rgba(20, 30, 45, .08)',
    'shadow-sm': '0 1px 2px rgba(20, 30, 45, .08), 0 4px 12px rgba(20, 30, 45, .06)',
  }),
  dark: Object.freeze({
    bg: '#0B0F12',
    'bg-2': '#0E1317',
    surface: '#12181D',
    'surface-2': '#171E24',
    'surface-3': '#1E262E',
    border: '#222B34',
    'border-2': '#2C3742',
    text: '#EEF3F8',
    'text-2': '#AEBAC6',
    'text-3': '#818D99',
    hover: 'rgba(190, 210, 230, .055)',
    danger: '#E5767A',
    'danger-soft': 'rgba(229, 118, 122, .15)',
    warn: '#E2B35C',
    'warn-soft': 'rgba(226, 179, 92, .14)',
    ok: '#6FC39A',
    'ok-soft': 'rgba(111, 195, 154, .14)',
    overlay: 'rgba(4, 7, 10, .55)',
    shadow: '0 18px 50px rgba(0, 0, 0, .5), 0 2px 6px rgba(0, 0, 0, .35)',
    'shadow-sm': '0 1px 2px rgba(0, 0, 0, .35), 0 4px 12px rgba(0, 0, 0, .25)',
  }),
});

/** Warme Farbwelt (Planwerk): ersetzt die Neutraltöne. Textfarben halten 4.5:1 auch auf hover/accent-soft/Meldungsflächen
 *  über bg-2 und surface-3 (Seitenleiste, Listen) – test/design.test.mjs. */
const WARM = Object.freeze({
  light: Object.freeze({
    bg: '#F6F3EE',
    'bg-2': '#EFEAE2',
    surface: '#FFFFFF',
    'surface-2': '#F7F4EF',
    'surface-3': '#EEE8DF',
    border: '#E4DDD2',
    'border-2': '#D6CDC0',
    text: '#221D18',
    'text-2': '#3D362F',
    'text-3': '#655C53',
    hover: 'rgba(60, 40, 10, .05)',
    danger: '#AC343A',
    // Warnung orange statt gold: in Planwerk ist Gold der Akzent – eine Warnung darf nicht wie ein Akzent aussehen
    warn: '#9C430D',
    'warn-soft': 'rgba(168, 72, 14, .10)',
    ok: '#236B4A',
    overlay: 'rgba(40, 30, 20, .35)',
  }),
  dark: Object.freeze({
    bg: '#0D0B0A',
    'bg-2': '#110F0E',
    surface: '#1B1816',
    'surface-2': '#231F1C',
    'surface-3': '#2C2723',
    border: '#2A2522',
    'border-2': '#383230',
    text: '#F0EBE3',
    'text-2': '#CFC6B9',
    'text-3': '#ACA49A',
    hover: 'rgba(255, 240, 220, .055)',
    danger: '#F58488',
    warn: '#EF8B55',
    'warn-soft': 'rgba(236, 123, 60, .14)',
    overlay: 'rgba(5, 4, 3, .62)',
  }),
});

/**
 * Akzentfarbe je App. accent = Flächen und Rahmen, accent-text = Text/Links in Akzentfarbe, accent-ink = Schrift auf accent.
 * info / info-soft = Hinweise (Meldungsleiste, Meldungen ohne Warnung): Zenit und Mail in der Akzentfarbe (wie bisher),
 * Planwerk neutral (warmes Grau) – dort ist Gold der Akzent und die Warnung orange, damit Hinweis und Warnung klar
 * unterscheidbar sind (docs/kern.md).
 */
const ACCENTS = Object.freeze({
  sphere: Object.freeze({
    light: Object.freeze({ accent: '#4F6F92', 'accent-hover': '#3B5878', 'accent-ink': '#FFFFFF', 'accent-text': '#4F6F92', 'accent-soft': 'rgba(79, 111, 146, .12)', info: '#4F6F92', 'info-soft': 'rgba(79, 111, 146, .12)' }),
    dark: Object.freeze({ accent: '#9CB5CE', 'accent-hover': '#C4D6E8', 'accent-ink': '#0B0F12', 'accent-text': '#9CB5CE', 'accent-soft': 'rgba(156, 181, 206, .14)', info: '#9CB5CE', 'info-soft': 'rgba(156, 181, 206, .14)' }),
  }),
  mail: Object.freeze({
    light: Object.freeze({ accent: '#2B67A3', 'accent-hover': '#23578C', 'accent-ink': '#FFFFFF', 'accent-text': '#2B67A3', 'accent-soft': 'rgba(43, 103, 163, .10)', info: '#2B67A3', 'info-soft': 'rgba(43, 103, 163, .10)' }),
    dark: Object.freeze({ accent: '#8FB6DD', 'accent-hover': '#A9C8E6', 'accent-ink': '#0B0F12', 'accent-text': '#8FB6DD', 'accent-soft': 'rgba(143, 182, 221, .12)', info: '#8FB6DD', 'info-soft': 'rgba(143, 182, 221, .12)' }),
  }),
  planwerk: Object.freeze({
    light: Object.freeze({ accent: '#C9861A', 'accent-hover': '#B87816', 'accent-ink': '#1A1206', 'accent-text': '#845711', 'accent-soft': 'rgba(201, 134, 26, .12)', info: '#5E554C', 'info-soft': 'rgba(94, 85, 76, .10)' }),
    dark: Object.freeze({ accent: '#E8A530', 'accent-hover': '#F5C25A', 'accent-ink': '#1A1206', 'accent-text': '#F5C25A', 'accent-soft': 'rgba(232, 165, 48, .14)', info: '#BDB3A6', 'info-soft': 'rgba(207, 198, 185, .10)' }),
  }),
});

/** Apps: Farbwelt, Akzent, eigene Grundwerte (Schrift). «sphere» ist der Standard (= Zenit). */
const APPS = Object.freeze({
  sphere: Object.freeze({ tone: 'cool', accent: 'sphere', base: Object.freeze({}) }),
  zenit: Object.freeze({ tone: 'cool', accent: 'sphere', base: Object.freeze({}) }),
  mail: Object.freeze({ tone: 'cool', accent: 'mail', base: Object.freeze({}) }),
  planwerk: Object.freeze({
    tone: 'warm',
    accent: 'planwerk',
    // Inter bringt Planwerk selbst mit (@fontsource-variable/inter) – sonst Segoe UI
    base: Object.freeze({ font: '"Inter Variable", "Segoe UI", system-ui, sans-serif', 'font-display': '"Inter Variable", "Segoe UI", system-ui, sans-serif', 'text-md': '14px' }),
  }),
});

const THEMES = Object.freeze(['light', 'dark']);

function checkArgs(app, theme) {
  if (!APPS[app]) throw new TypeError(`Unbekannte App: ${app}`);
  if (!THEMES.includes(theme)) throw new TypeError(`Unbekanntes Thema: ${theme}`);
}

/** Farbwerte (ohne Präfix) für App + Thema. */
function themeTokens(app = 'sphere', theme = 'dark') {
  checkArgs(app, theme);
  const a = APPS[app];
  return { ...COOL[theme], ...(a.tone === 'warm' ? WARM[theme] : {}), ...ACCENTS[a.accent][theme] };
}

/** Alle Werte (ohne Präfix) für App + Thema. */
function tokens(app = 'sphere', theme = 'dark') {
  checkArgs(app, theme);
  return { ...BASE, ...APPS[app].base, ...themeTokens(app, theme) };
}

/** Farben für das Electron-Fenster (vor dem Laden der Oberfläche). */
function windowColors(theme = 'dark', app = 'sphere') {
  const t = themeTokens(app, theme);
  return { backgroundColor: t.bg, textColor: t.text, titleBarOverlay: { color: t.bg, symbolColor: t['text-2'], height: parseInt(BASE['topbar-h'], 10) } };
}

// ------------------------------------------------------------------ CSS erzeugen

const decls = (obj, indent = '  ') =>
  Object.entries(obj)
    .map(([k, v]) => `${indent}${PREFIX}${k}: ${v};`)
    .join('\n');

function diffKeys(app) {
  const keys = new Set();
  for (const theme of THEMES) {
    const base = themeTokens('sphere', theme);
    const own = themeTokens(app, theme);
    for (const k of Object.keys(own)) if (own[k] !== base[k]) keys.add(k);
  }
  return [...keys];
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

/** Inhalt von tokens.css. */
function buildCss() {
  const out = [];
  out.push('/* Sphere-Apps – Design-Grundlage (CSS-Variablen). ERZEUGT aus design/tokens.cjs – nicht von Hand ändern:');
  out.push('   node design/build.mjs');
  out.push('   Benutzung: <html data-theme="dark|light" data-app="zenit|mail|planwerk">. Ohne data-theme gilt die');
  out.push('   Einstellung von Windows. data-theme und data-app am selben Element (normal <html>) oder data-app weiter');
  out.push('   aussen; verschachtelte Bereiche mit eigenem data-theme sind möglich. */');
  out.push('');
  out.push(`:root {\n${decls(BASE)}\n}`);
  out.push('');
  out.push('/* Hell (Standard) */');
  out.push(`:root,\n[data-theme="light"] {\n  color-scheme: light;\n${decls(themeTokens('sphere', 'light'))}\n}`);
  out.push('');
  out.push('/* Dunkel */');
  out.push(`[data-theme="dark"] {\n  color-scheme: dark;\n${decls(themeTokens('sphere', 'dark'))}\n}`);
  out.push('');
  out.push(`@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n    color-scheme: dark;\n${decls(themeTokens('sphere', 'dark'), '    ')}\n  }\n}`);
  for (const app of Object.keys(APPS)) {
    if (app === 'sphere') continue;
    const keys = diffKeys(app);
    const base = APPS[app].base;
    if (!keys.length && !Object.keys(base).length) {
      out.push('');
      out.push(`/* ${app}: Standard-Aussehen (keine Abweichungen) */`);
      continue;
    }
    out.push('');
    out.push(`/* ${app} */`);
    if (Object.keys(base).length) out.push(`[data-app="${app}"] {\n${decls(base)}\n}`);
    if (keys.length) {
      out.push(`[data-app="${app}"],\n[data-app="${app}"] [data-theme="light"] {\n${decls(pick(themeTokens(app, 'light'), keys))}\n}`);
      out.push(`[data-app="${app}"][data-theme="dark"],\n[data-app="${app}"] [data-theme="dark"] {\n${decls(pick(themeTokens(app, 'dark'), keys))}\n}`);
      out.push(`@media (prefers-color-scheme: dark) {\n  [data-app="${app}"]:not([data-theme="light"]) {\n${decls(pick(themeTokens(app, 'dark'), keys), '    ')}\n  }\n}`);
    }
  }
  return out.join('\n') + '\n';
}

module.exports = { PREFIX, BASE, COOL, WARM, ACCENTS, APPS, THEMES, themeTokens, tokens, windowColors, buildCss };
