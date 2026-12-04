// Typen der Design-Grundlage (design/tokens.cjs). CSS: tokens.css + sphere.css.
export type AppId = 'sphere' | 'zenit' | 'mail' | 'planwerk';
export type Theme = 'light' | 'dark';
export declare const PREFIX: '--sph-';
export declare const BASE: Readonly<Record<string, string>>;
export declare const COOL: Readonly<Record<Theme, Readonly<Record<string, string>>>>;
export declare const WARM: Readonly<Record<Theme, Readonly<Record<string, string>>>>;
export declare const ACCENTS: Readonly<Record<string, Readonly<Record<Theme, Readonly<Record<string, string>>>>>>;
export declare const APPS: Readonly<Record<AppId, Readonly<{ tone: 'cool' | 'warm'; accent: string; base: Readonly<Record<string, string>> }>>>;
export declare const THEMES: readonly Theme[];
/** Farbwerte (ohne Präfix) für App + Thema */
export declare function themeTokens(app?: AppId, theme?: Theme): Record<string, string>;
/** alle Werte (ohne Präfix) für App + Thema */
export declare function tokens(app?: AppId, theme?: Theme): Record<string, string>;
/** Farben für BrowserWindow (backgroundColor, titleBarOverlay) – gegen weisses Aufblitzen beim Start */
export declare function windowColors(theme?: Theme, app?: AppId): { backgroundColor: string; textColor: string; titleBarOverlay: { color: string; symbolColor: string; height: number } };
/** Inhalt von tokens.css */
export declare function buildCss(): string;
