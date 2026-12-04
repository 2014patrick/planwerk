// Typen für die reine Logik der App-Leiste (ui/app-leiste/logik.js).
import type { LeistenEintrag } from './app-leiste.js';

export declare const GRUPPEN: readonly { readonly id: 'office' | 'weitere'; readonly titel: string }[];
export declare function eintraegePruefen(liste: unknown): LeistenEintrag[];
export declare function gruppieren(eintraege: readonly LeistenEintrag[]): { id: string; titel: string; eintraege: LeistenEintrag[] }[];
export declare function tasteAuswerten(e: { key?: string; code?: string; altKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; metaKey?: boolean; repeat?: boolean; isComposing?: boolean } | null): { typ: 'leiste' } | { typ: 'app'; taste: number } | null;
export declare function leisteBehaeltTaste(
  e: { key?: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean } | null,
  o?: { ort?: 'feld' | 'knopf'; offen?: boolean },
): boolean;
export declare function navigation(laengen: readonly number[], spalten: number, index: number, richtung: 'links' | 'rechts' | 'oben' | 'unten' | 'anfang' | 'ende'): number;
export declare function typAhead(eintraege: readonly { name: string }[], start: number, buchstabe: string): number;
export declare function kachelBeschriftung(e: LeistenEintrag): string;
export declare function kachelAktion(e: LeistenEintrag | null | undefined): 'schliessen' | 'starten' | 'installieren' | 'nichts';
export declare function ersatzBuchstabe(name: string): string;
export declare function feldLage(
  knopf: { left: number; right: number; top: number; bottom: number },
  feld: { breite: number; hoehe: number },
  fenster: { breite: number; hoehe: number },
  abstand?: number,
  rand?: number,
): { links: number; oben: number; maxHoehe: number | null };
