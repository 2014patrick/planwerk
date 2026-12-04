// Typen für die App-Leiste (ui/app-leiste/app-leiste.js).

export declare const APP_LEISTE_VERSION: string;

export type LeistenZustand = 'aktuell' | 'bereit' | 'bestaetigen' | 'fehlt';
export interface LeistenEintrag {
  id: string;
  name: string;
  beschreibung: string;
  gruppe: 'office' | 'weitere';
  taste: number | null;
  farbe: string;
  zustand: LeistenZustand;
  version: string | null;
  installierbar: boolean;
}
export interface LeistenErgebnis {
  ok: boolean;
  grund?: string;
  meldung?: string;
  /** installieren(): 'sphere-office', wenn Sphere Office geöffnet wurde (statt der Download-Seite) */
  ueber?: string;
}
/** Verbindung zum Hauptprozess (createVerbund().ipc() über das Preload-Skript). */
export interface LeistenQuelle {
  liste(): Promise<LeistenEintrag[]>;
  /** o.eigenesFenster: Umschalt+Klick – eigenes Fenster statt Wechsel im gleichen Fenster (ab App-Leiste 1.1). */
  starten(id: string, o?: { eigenesFenster?: boolean }): Promise<LeistenErgebnis>;
  installieren(id: string): Promise<LeistenErgebnis>;
}
/** design: folgt der Design-Grundlage des Kerns (design/tokens.css, --sph-*), also data-theme/data-app der App. */
export type LeistenThema = 'dunkel' | 'hell' | 'auto' | 'design';

export declare class AppLeiste {
  constructor(o?: { app?: string | null; quelle?: LeistenQuelle | null; thema?: LeistenThema; tastenkuerzel?: boolean; dokument?: Document; fenster?: Window });
  readonly element: HTMLDivElement;
  quelle: LeistenQuelle | null;
  thema: LeistenThema;
  tastenkuerzel: boolean;
  readonly offen: boolean;
  eintraege: LeistenEintrag[] | null;
  oeffnen(fokusId?: string | null): void;
  schliessen(): void;
  umschalten(): void;
  laden(): Promise<LeistenEintrag[]>;
  aktivieren(id: string): Promise<void>;
  taste(n: number): Promise<void>;
  zerstoeren(): void;
}

export declare function defineAppLeiste(name?: string, registry?: CustomElementRegistry): CustomElementConstructor;
