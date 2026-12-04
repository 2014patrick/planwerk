'use strict';
// Dateizugriff des Tresors – in Electron OHNE die ASAR-Sonderbehandlung (wie electron/update/fs.cjs).
//
// Electron behandelt im normalen «fs» jeden Pfad mit einem Teil «*.asar» als Archiv. Datenordner liegen zwar
// selten unter solchen Pfaden, aber der Tresor soll sich in Node (Tests) und Electron genau gleich verhalten.
// «original-fs» ist das unveränderte fs von Node. Der Modulname steht in einer Variablen, damit Bündler ihn
// nicht auflösen wollen.

const ORIGINAL_FS = 'original-fs';

function load() {
  if (process.versions && process.versions.electron) {
    try {
      return require(ORIGINAL_FS);
    } catch {
      /* ältere Electron-Varianten ohne original-fs: dann node:fs */
    }
  }
  return require('node:fs');
}

module.exports = load();
