// Typen zu design/darstellung.mjs (Personalisierung, Design 1.2.1)
export type Dichte = 'kompakt' | 'normal' | 'luftig';
export interface Darstellung { akzent: string; dichte: Dichte; groesse: number }
export declare const AKZENTE: readonly Readonly<{ id: string; name: string; hell: string; dunkel: string }>[];
export declare const DICHTEN: readonly Readonly<{ id: Dichte; name: string }>[];
export declare const GROESSEN: readonly number[];
export declare const STANDARD: Readonly<Darstellung>;
export declare function darstellungPruefen(x: unknown): Darstellung;
export declare function darstellungAnwenden(el: { dataset: Record<string, string | undefined>; style?: { setProperty(name: string, value: string): void } } | null | undefined, x: unknown): Darstellung;
export declare function zoomFaktor(x: unknown): number;
/** Höhe der Fensterknöpfe (titleBarOverlay) zur Titelleiste: Math.round(basis × Grösse / 100); basis 1–200. */
export declare function titelleisteHoehe(basis: number, x: unknown): number;
