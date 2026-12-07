// Typen der Design-Grundlage (design/tokens.cjs). CSS: tokens.css + sphere.css.
export type AppId = 'sphere' | 'zenit' | 'mail' | 'planwerk';
export type Theme = 'light' | 'dark';
export declare const PREFIX: '--sph-';
export declare const BASE: Readonly<Record<string, string>>;
export declare const COOL: Readonly<Record<Theme, Readonly<Record<string, string>>>>;
export declare const WARM: Readonly<Record<Theme, Readonly<Record<string, string>>>>;
export declare const ACCENTS: Readonly<Record<string, Readonly<Record<Theme, Readonly<Record<string, string>>>>>>;
export declare const APPS: Readonly<Record<AppId, Readonly<{ tone: 'cool' | 'warm'; accent: string; base: Readonly<Record<string, string>> }>>>;
export declare const AKZENTE: Readonly<Record<string, Readonly<{ name: string; light: Readonly<Record<string, string>>; dark: Readonly<Record<string, string>> }>>>;
export declare const DICHTEN: Readonly<Record<'kompakt' | 'normal' | 'luftig', Readonly<{ name: string; werte: Readonly<Record<string, string>> }>>>;
export declare const GROESSEN: readonly number[];
/** gespeicherte Darstellung prüfen (unbekannte Werte → Standard) */
export declare function darstellungPruefen(x: unknown): { akzent: string; dichte: 'kompakt' | 'normal' | 'luftig'; groesse: number };
/** Inhalt von darstellung.mjs */
export declare function buildDarstellungMjs(): string;
export declare const THEMES: readonly Theme[];
/** Farbwerte (ohne Präfix) für App + Thema */
export declare function themeTokens(app?: AppId, theme?: Theme): Record<string, string>;
/** alle Werte (ohne Präfix) für App + Thema */
export declare function tokens(app?: AppId, theme?: Theme): Record<string, string>;
/** Farben für BrowserWindow (backgroundColor, titleBarOverlay) – gegen weisses Aufblitzen beim Start */
export declare function windowColors(theme?: Theme, app?: AppId): { backgroundColor: string; textColor: string; titleBarOverlay: { color: string; symbolColor: string; height: number } };
/** Inhalt von tokens.css */
export declare function buildCss(): string;
