'use strict';
/**
 * Datenschlüssel und Wiederherstellungsschlüssel.
 *
 * Der Datenschlüssel (256 Bit, zufällig) verschlüsselt alle Dateien. Er liegt
 * zweimal eingepackt im Datenordner:
 *   key.bin            – durch Windows (DPAPI) an das Benutzerkonto gebunden
 *   key-recovery.json  – mit dem Wiederherstellungsschlüssel (160 Bit, scrypt)
 * Geht Windows verloren, öffnet der Wiederherstellungsschlüssel die Daten und
 * alle automatischen Sicherungen auf jedem PC wieder.
 *
 * Die Umsetzung kommt aus dem gemeinsamen Tresor-Kern (vendor/sphere-core/electron/vault,
 * Format «planwerk»): gleiche Schlüssel (8 Gruppen à 4, Crockford-Base32 ohne I, L, O, U),
 * gleiche Hülle (scrypt logN 16, AES-256-GCM, AAD «planwerk:recovery-v1») – Dateien aus
 * Planwerk 1.1/1.2 bleiben gültig und umgekehrt. Einpacken und Öffnen laufen asynchron
 * (scrypt blockiert den Hauptprozess nicht mehr).
 */
const V = require('../vendor/sphere-core/electron/vault/index.cjs');

const SCHEME = 'planwerk';

/** Neuer Wiederherstellungsschlüssel, z. B. «7K3M-Q9XA-…» (8 Gruppen à 4) und seine 20 Bytes. */
function newRecoveryCode() {
  const code = V.generateRecoveryCode(SCHEME);
  return { code, bytes: V.recoverySecret(code, SCHEME) };
}

/** Eingabe tolerant lesen: Leer- und Trennzeichen egal, O→0, I/L→1. Wirft bei ungültigem Aufbau. */
function normalizeCode(input) {
  const bytes = V.recoverySecret(input, SCHEME);
  if (!bytes) throw new V.VaultError('BAD_RECOVERY', V.RECOVERY_FORMAT_HINT[SCHEME]);
  return bytes;
}

/** Gruppe n (0–7) eines Codes in bereinigter Form – für die Kontrollabfrage. */
function codeGroup(code, n) {
  return V.recoveryGroup(code, n, SCHEME);
}

/** Stimmt die eingegebene Gruppe n mit dem Code überein? (tolerant wie beim Entsperren) */
function groupMatches(code, n, input) {
  return V.checkRecoveryGroups(code, [{ pos: n, value: input }], SCHEME);
}

/** Packt den Datenschlüssel mit dem Wiederherstellungsschlüssel ein (Code als Text oder die 20 Bytes). */
function wrapKey(dataKey, code) {
  return V.planwerkWrapRecovery(dataKey, code);
}

/** Öffnet den Datenschlüssel – wirft bei falschem Code («passt nicht zu diesen Daten»). */
function unwrapKey(wrap, code) {
  return V.planwerkUnwrapRecovery(wrap, code);
}

/** Kurze, nicht geheime Kennung eines Datenschlüssels (zum Zuordnen von Sicherungen). */
function keyId(dataKey) {
  return V.planwerkKeyId(dataKey);
}

module.exports = { newRecoveryCode, normalizeCode, codeGroup, groupMatches, wrapKey, unwrapKey, keyId };
