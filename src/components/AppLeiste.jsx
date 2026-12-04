import { useEffect, useRef } from 'react';
import { AppLeiste } from '../../vendor/sphere-core/ui/app-leiste/app-leiste.js';

/**
 * App-Leiste der Sphere-Apps (gemeinsamer Kern): Knopf mit allen Sphere-Apps wie das Kachelmenü bei Microsoft 365.
 * Alt+A öffnet sie, Alt+1 … Alt+9 wechselt direkt (1 Zenit, 2 Mail, 3 Planwerk, 4 Folio …). Nicht installierte Apps
 * erscheinen grau mit «Installieren». Die Oberfläche bekommt keine Pfade – starten, installieren und nachfragen
 * macht der Hauptprozess. Farben aus der Design-Grundlage (thema «design»: Planwerk-Gold, hell/dunkel).
 */
export default function AppLeisteKnopf() {
  const ref = useRef(null);
  useEffect(() => {
    if (!window.sphereVerbund || !ref.current) return undefined;
    const leiste = new AppLeiste({ app: 'planwerk', quelle: window.sphereVerbund, thema: 'design' });
    ref.current.append(leiste.element);
    return () => leiste.zerstoeren();
  }, []);
  return <span ref={ref} className="app-leiste" />;
}
