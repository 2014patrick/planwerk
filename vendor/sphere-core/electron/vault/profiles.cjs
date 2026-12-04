'use strict';
// Profile des Tresors (createTresor): Dateinamen, Kennungen und Zusatzdaten (AAD) je App.
//
//   ZENIT_PROFILE        genau das Format von Zenit bis 1.4 («zenit-tresor» v1) – Zenit liest und schreibt
//                        damit seine bestehenden Dateien weiter, ohne Umwandlung.
//   sphereProfile(appId) Standard für neue Apps (PDF, Tabellen, …): gleicher Aufbau, eigene Kennungen je App
//                        («sphere-tresor» v1, AAD «sphere:<appId>:…»), damit Dateien zweier Apps nie
//                        verwechselt werden können.

const ZENIT_PROFILE = Object.freeze({
  id: 'zenit',
  files: Object.freeze({ header: 'tresor.json', data: 'daten.bin', device: 'geraet.key' }),
  header: Object.freeze({ format: 'zenit-tresor', version: 1 }),
  backup: Object.freeze({ format: 'zenit-sicherung', version: 1 }),
  magic: 'SKV1',
  aad: Object.freeze({ data: 'zenit:daten:v1', wrap: 'zenit:schluessel:v1', recovery: 'zenit:notfall:v1' }),
  recovery: 'zenit',
});

const APP_ID = /^[a-z][a-z0-9-]{1,30}$/;

/** Standard-Profil für eine App, z. B. sphereProfile('pdf'). */
function sphereProfile(appId) {
  if (typeof appId !== 'string' || !APP_ID.test(appId)) throw new TypeError(`Ungültige App-Kennung: ${appId}`);
  return Object.freeze({
    id: appId,
    files: Object.freeze({ header: 'tresor.json', data: 'daten.bin', device: 'geraet.key' }),
    header: Object.freeze({ format: 'sphere-tresor', version: 1, app: appId }),
    backup: Object.freeze({ format: 'sphere-sicherung', version: 1, app: appId }),
    magic: 'SPT1',
    aad: Object.freeze({ data: `sphere:${appId}:daten:v1`, wrap: `sphere:${appId}:schluessel:v1`, recovery: `sphere:${appId}:notfall:v1` }),
    recovery: 'zenit',
  });
}

const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Prüft ein Profil (auch eigene) und gibt es zurück. */
function checkProfile(p) {
  const ok =
    !!p &&
    typeof p.id === 'string' &&
    p.files &&
    ['header', 'data', 'device'].every((k) => typeof p.files[k] === 'string' && FILE.test(p.files[k])) &&
    new Set([p.files.header, p.files.data, p.files.device]).size === 3 &&
    p.header &&
    typeof p.header.format === 'string' &&
    Number.isInteger(p.header.version) &&
    p.backup &&
    typeof p.backup.format === 'string' &&
    Number.isInteger(p.backup.version) &&
    typeof p.magic === 'string' &&
    p.magic.length >= 3 &&
    p.aad &&
    ['data', 'wrap', 'recovery'].every((k) => typeof p.aad[k] === 'string' && p.aad[k].length > 0) &&
    new Set([p.aad.data, p.aad.wrap, p.aad.recovery]).size === 3 &&
    (p.recovery === 'zenit' || p.recovery === 'planwerk');
  if (!ok) throw new TypeError('Ungültiges Tresor-Profil');
  return p;
}

module.exports = { ZENIT_PROFILE, sphereProfile, checkProfile };
