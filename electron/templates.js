'use strict';
/**
 * Eingebaute Projektvorlagen. Die Elektro-Vorlagen folgen den Abläufen in der
 * Schweiz (NIV, NIN, Werkvorschriften der Netzbetreiber) und sind als Startpunkt
 * gedacht – jede Karte und Checkliste lässt sich danach anpassen.
 */

const T = (title, extra = {}) => ({ title, ...extra });

const BUILTIN = {
  kanban: {
    title: 'Kanban-Board', group: 'Allgemein', view: 'board',
    description: 'Spalten «Zu erledigen», «In Arbeit» und «Erledigt».',
    sections: [{ title: 'Zu erledigen', tasks: [] }, { title: 'In Arbeit', tasks: [] }, { title: 'Erledigt', tasks: [] }],
  },
  simple: {
    title: 'Aufgabenliste', group: 'Allgemein', view: 'list',
    description: 'Eine einfache Liste, Abschnitte nach Bedarf.',
    sections: [{ title: '', tasks: [] }],
  },
  empty: {
    title: 'Leer', group: 'Allgemein', view: 'board',
    description: 'Eine leere Liste – du baust den Rest selbst.',
    sections: [{ title: 'Liste', tasks: [] }],
  },
  'elektro-installation': {
    title: 'Elektroinstallation (Neubau/Umbau)', group: 'Elektro', view: 'board', color: 'gelb', background: 'graphit',
    description: 'Von der Installationsanzeige über Rohbau und Fertigmontage bis Erstprüfung, SiNa und Abnahme.',
    sections: [
      { title: 'Vorbereitung', tasks: [
        T('Installationsanzeige beim Netzbetreiber einreichen', { priority: 2, description: 'Vor Beginn der Arbeiten gemäss Werkvorschriften des Netzbetreibers.', checklist: ['Objekt und Parzelle angeben', 'Anschlussleistung und Messkonzept', 'Unterschrift der fachkundigen Person'] }),
        T('Technisches Anschlussgesuch (bei neuem Anschluss / mehr Leistung)', { checklist: ['Leistungsbedarf berechnet', 'Hausanschluss (Kabel, Anschlussüberstromunterbrecher)', 'Situationsplan beigelegt'] }),
        T('Pläne und Schemas prüfen', { checklist: ['Installationsplan', 'Prinzipschema Hauptverteilung', 'Apparate- und Leuchtenliste', 'Offene Punkte mit Bauleitung/Architekt geklärt'] }),
        T('Material bestellen', { checklist: ['Rohr und Dosen (Rohbau)', 'Kabel und Drähte', 'Verteilung und Apparate', 'Schalter, Steckdosen, Leuchten'] }),
        T('Termine mit Bauleitung abstimmen'),
      ] },
      { title: 'Rohinstallation', tasks: [
        T('Decke: Rohre und Dosen einlegen', { checklist: ['Einlegearbeiten nach Plan', 'Fotos vor dem Betonieren'] }),
        T('Wände: Rohinstallation', { checklist: ['Dosenhöhen kontrolliert', 'Leerrohre für Zukunft eingeplant'] }),
        T('Fundamenterder und Schutzpotentialausgleich', { checklist: ['Fundamenterder verlegt und fotografiert', 'Anschlussfahnen gesetzt', 'Haupterdungsschiene vorgesehen'] }),
        T('Fotodokumentation Rohinstallation'),
      ] },
      { title: 'Fertigmontage', tasks: [
        T('Leitungen einziehen und beschriften'),
        T('Verteilung montieren und verdrahten', { checklist: ['Stromkreise beschriftet', 'Überstromunterbrecher gemäss Plan', 'Fehlerstrom-Schutzeinrichtungen (RCD) gemäss NIN', 'Überspannungsschutz (falls vorgesehen)'] }),
        T('Schalter, Steckdosen und Leuchten montieren'),
        T('Apparate anschliessen', { checklist: ['Küche', 'Waschmaschine / Tumbler', 'Heizung / Wärmepumpe', 'Lüftung', 'Storen / Rollladen'] }),
      ] },
      { title: 'Prüfung & Abnahme', tasks: [
        T('Erstprüfung: Besichtigen, Erproben, Messen', { priority: 1, checklist: ['Besichtigen (Auswahl und Ausführung)', 'Erproben (Funktion, Schutz- und Sicherheitseinrichtungen)', 'Messen (siehe Mess- und Prüfprotokoll)'] }),
        T('Mess- und Prüfprotokoll erstellen', { priority: 1, checklist: 'messprotokoll' }),
        T('Schlusskontrolle durch kontrollberechtigte Person', { priority: 1 }),
        T('Sicherheitsnachweis (SiNa) erstellen und übergeben', { priority: 1, checklist: ['SiNa ausgefüllt und unterschrieben', 'Mess- und Prüfprotokoll beigelegt', 'SiNa dem Eigentümer übergeben', 'Kopie an Netzbetreiber (wenn verlangt)', 'Abnahmekontrolle durch unabhängiges Kontrollorgan (wenn vorgeschrieben)'] }),
        T('Abnahme mit Bauherrschaft / Bauleitung', { checklist: ['Begehung', 'Mängelliste erstellt', 'Mängel behoben', 'Abnahmeprotokoll unterschrieben'] }),
      ] },
      { title: 'Abschluss', tasks: [
        T('Fertigstellungsanzeige an Netzbetreiber'),
        T('Dokumentation übergeben', { checklist: ['Revisionspläne und Schemas', 'Mess- und Prüfprotokoll', 'Sicherheitsnachweis', 'Bedienungsanleitungen und Garantien', 'Apparateliste'] }),
        T('Rapporte und Regiearbeiten abrechnen'),
        T('Restmaterial zurück ins Lager'),
      ] },
    ],
  },
  'elektro-abnahme': {
    title: 'Abnahme & Sicherheitsnachweis', group: 'Elektro', view: 'list', color: 'gruen',
    description: 'Prüfablauf bis zur Übergabe: Erstprüfung, Mess- und Prüfprotokoll, Schlusskontrolle, SiNa.',
    sections: [
      { title: 'Prüfung', tasks: [
        T('Besichtigen', { checklist: ['Schutz gegen elektrischen Schlag (Basis- und Fehlerschutz)', 'Auswahl und Einstellung der Schutzorgane', 'Leiterquerschnitte und Verlegeart', 'Kennzeichnung von Stromkreisen und Leitern', 'Brandschutz und Abschottungen', 'Zugänglichkeit und Beschriftung der Verteilung'] }),
        T('Erproben', { checklist: ['Funktion Schalter und Steuerungen', 'Prüftaste der RCD', 'Not-Aus und Sicherheitsfunktionen (falls vorhanden)'] }),
        T('Messen', { priority: 1, checklist: 'messprotokoll' }),
      ] },
      { title: 'Nachweis', tasks: [
        T('Mess- und Prüfprotokoll vervollständigen', { priority: 1 }),
        T('Schlusskontrolle durchführen', { priority: 1 }),
        T('Sicherheitsnachweis (SiNa) ausstellen', { priority: 1, checklist: ['Angaben zum Objekt und Eigentümer', 'Kontrollperiode eingetragen', 'Unterschrift kontrollberechtigte Person'] }),
        T('Abnahmekontrolle durch unabhängiges Kontrollorgan (wenn vorgeschrieben)'),
      ] },
      { title: 'Übergabe', tasks: [
        T('SiNa und Protokoll dem Eigentümer übergeben'),
        T('Kopie an Netzbetreiber senden (wenn verlangt)'),
        T('Mängel nachkontrollieren und schliessen'),
      ] },
    ],
  },
  'elektro-service': {
    title: 'Service & Störungen', group: 'Elektro', view: 'board', color: 'orange',
    description: 'Störungsmeldungen vom Eingang bis zur Rapportierung.',
    sections: [
      { title: 'Gemeldet', tasks: [T('Beispiel: FI löst aus – Küche', { checklist: ['Kunde und Adresse', 'Zugang / Schlüssel', 'Termin vereinbart'] })] },
      { title: 'Geplant', tasks: [] },
      { title: 'Vor Ort', tasks: [] },
      { title: 'Erledigt – Rapport offen', tasks: [] },
      { title: 'Abgerechnet', tasks: [] },
    ],
  },
};

/** Checklisten, die man in jede Karte einfügen kann. */
const CHECKLISTS = {
  messprotokoll: {
    title: 'Mess- und Prüfprotokoll (NIN)', group: 'Elektro',
    items: [
      'Durchgängigkeit Schutzleiter und Schutzpotentialausgleich',
      'Isolationswiderstand',
      'Schleifenimpedanz / Kurzschlussstrom (Abschaltbedingungen)',
      'Fehlerstrom-Schutzeinrichtungen (RCD): Auslösezeit und Auslösestrom',
      'Spannung, Polarität und Drehfeld',
      'Erdungswiderstand (falls erforderlich)',
      'Funktionsprüfung',
      'Messwerte und Messgerät im Protokoll eingetragen',
    ],
  },
  sina: {
    title: 'Sicherheitsnachweis (SiNa)', group: 'Elektro',
    items: ['SiNa ausgefüllt und unterschrieben', 'Mess- und Prüfprotokoll beigelegt', 'SiNa dem Eigentümer übergeben', 'Kopie an Netzbetreiber (wenn verlangt)'],
  },
  abnahme: {
    title: 'Abnahme mit Bauherrschaft', group: 'Elektro',
    items: ['Begehung durchgeführt', 'Mängelliste erstellt', 'Mängel behoben', 'Abnahmeprotokoll unterschrieben', 'Dokumentation übergeben'],
  },
  baustart: {
    title: 'Baustart', group: 'Allgemein',
    items: ['Pläne aktuell', 'Material bestellt', 'Zugang und Schlüssel geklärt', 'Ansprechperson vor Ort bekannt'],
  },
};

function resolveChecklist(c) {
  if (typeof c === 'string') return CHECKLISTS[c] ? [...CHECKLISTS[c].items] : [];
  return Array.isArray(c) ? c : [];
}

/** Übersicht für die Oberfläche (ohne Inhalt). */
function builtinList() {
  return {
    projects: Object.entries(BUILTIN).map(([key, t]) => ({
      key, title: t.title, group: t.group, description: t.description, view: t.view,
      lists: t.sections.map((s) => s.title).filter(Boolean),
      tasks: t.sections.reduce((n, s) => n + s.tasks.length, 0),
    })),
    checklists: Object.entries(CHECKLISTS).map(([key, c]) => ({ key, title: c.title, group: c.group, count: c.items.length })),
  };
}

module.exports = { BUILTIN, CHECKLISTS, resolveChecklist, builtinList };
