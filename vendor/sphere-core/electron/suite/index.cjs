'use strict';
// Verbund der Sphere-Apps (CommonJS) – App-Leiste und Querverbindungen. Beschreibung: docs/verbund.md (sphere-core).
//   CommonJS:   const verbund = require('<…>/vendor/sphere-core/electron/suite/index.cjs')
//   ES-Module:  import { createVerbund } from '<…>/vendor/sphere-core/electron/suite/index.cjs'
//   TypeScript: import { createVerbund } from '<…>/vendor/sphere-core/electron/suite'  (Typen: index.d.ts)
// Kopie in einer App nie von Hand ändern.

const VERBUND_VERSION = '1.2.0';

const { KATALOG, KATALOG_VERSION, KATALOG_QUELLE, ZENTRAL_URL, katalogEintrag, eintragFuerSchema, katalogPruefen, katalogExport, zentralePruefen, katalogAktualisieren } = require('./katalog.cjs');
const {
  windowsPfadPruefen,
  lokalerPfadPruefen,
  appsOrdner,
  verknuepfungsOrdner,
  fensterOrdner,
  installationsWurzeln,
  standardOrte,
  istStandardOrt,
  istWindowsProgramm,
} = require('./pfade.cjs');
const {
  LINK_VERSION,
  MAX_LINK,
  SCHEMA,
  SCHEMATA,
  LinkFehler,
  linkLesen,
  linkBauen,
  absichtBeschreiben,
  mailtoBauen,
  mailtoLesen,
  aktionenVon,
  emailGueltig,
} = require('./links.cjs');
const {
  SLK_VERSION,
  VerknuepfungsFehler,
  neuerSchluessel,
  versiegeln,
  oeffnen,
  codeErzeugen,
  codeLesen,
  kanalDatei,
  kanalSchreiben,
  kanalLesen,
  kanalEntfernen,
} = require('./verknuepfung.cjs');
const { REGISTRIERUNG_FORMAT, registrierungLesen, registrierungSchreiben, registrierungEntfernen, registrierungPruefen } = require('./registrierung.cjs');
const { regDateiParsen, deinstallationsEintraege } = require('./registry.cjs');
const { appFinden, appsFinden, kandidatPruefen } = require('./finden.cjs');
const { startUmgebung, istErhoeht, programmStarten, Freigaben } = require('./starten.cjs');
const { linkArgumente, absichtenAusArgv, dateienAusArgv, AbsichtenPuffer, zweiteInstanzVerbinden } = require('./einzelinstanz.cjs');
const { PROTOKOLL_ARGUMENTE, protokollBefehl, protokollRegistrieren, protokollEntfernen } = require('./protokoll.cjs');
const { createVerbund, electronBestaetigung, eigeneInstallation, KANAELE, FREIGABEN_DATEI } = require('./verbund.cjs');
const { FENSTER_VERSION, uebergabeBauen, uebergabePruefen, uebergabeAusArgv, lageSichtbar } = require('./fenster.cjs');

module.exports = {
  VERBUND_VERSION,
  // Katalog
  KATALOG,
  KATALOG_VERSION,
  KATALOG_QUELLE,
  ZENTRAL_URL,
  katalogEintrag,
  eintragFuerSchema,
  katalogPruefen,
  // zentrale App-Liste (signiert, bei der Update-Prüfung holen: katalogAktualisieren({ holen }))
  katalogExport,
  zentralePruefen,
  katalogAktualisieren,
  // Verbund einer App
  createVerbund,
  electronBestaetigung,
  eigeneInstallation,
  KANAELE,
  FREIGABEN_DATEI,
  // Links (Querverbindungen)
  LINK_VERSION,
  MAX_LINK,
  SCHEMA,
  SCHEMATA,
  LinkFehler,
  linkLesen,
  linkBauen,
  absichtBeschreiben,
  mailtoBauen,
  mailtoLesen,
  aktionenVon,
  emailGueltig,
  // Befehlszeile / zweite Instanz
  linkArgumente,
  absichtenAusArgv,
  dateienAusArgv,
  AbsichtenPuffer,
  zweiteInstanzVerbinden,
  // Protokoll
  PROTOKOLL_ARGUMENTE,
  protokollBefehl,
  protokollRegistrieren,
  protokollEntfernen,
  // Verknüpfungen (sphere-link v1)
  SLK_VERSION,
  VerknuepfungsFehler,
  neuerSchluessel,
  versiegeln,
  oeffnen,
  codeErzeugen,
  codeLesen,
  kanalDatei,
  kanalSchreiben,
  kanalLesen,
  kanalEntfernen,
  // Wechsel im gleichen Fenster (Verbund 1.1)
  FENSTER_VERSION,
  uebergabeBauen,
  uebergabePruefen,
  uebergabeAusArgv,
  lageSichtbar,
  // Anmeldung, Erkennen, Starten
  REGISTRIERUNG_FORMAT,
  registrierungLesen,
  registrierungSchreiben,
  registrierungEntfernen,
  registrierungPruefen,
  regDateiParsen,
  deinstallationsEintraege,
  appFinden,
  appsFinden,
  kandidatPruefen,
  startUmgebung,
  istErhoeht,
  programmStarten,
  Freigaben,
  // Pfade
  windowsPfadPruefen,
  lokalerPfadPruefen,
  appsOrdner,
  verknuepfungsOrdner,
  fensterOrdner,
  installationsWurzeln,
  standardOrte,
  istStandardOrt,
  istWindowsProgramm,
};
