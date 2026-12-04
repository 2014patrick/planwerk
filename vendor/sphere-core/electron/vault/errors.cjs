'use strict';
// Fehler des Tresors. «code» ist für Programme (stabil), «message» ist für Menschen (Deutsch, wird angezeigt).
//
// Codes (wie in Zenit bis 1.4):
//   CORRUPT             Datei beschädigt oder unbekanntes Format
//   WRONG_PASSWORD      Passwort falsch
//   WRONG_RECOVERY      Wiederherstellungsschlüssel falsch
//   BAD_RECOVERY        Wiederherstellungsschlüssel hat ein ungültiges Format
//   NO_RECOVERY         kein Wiederherstellungsschlüssel eingerichtet
//   WEAK                Passwort zu kurz
//   EXISTS              es gibt schon einen Tresor
//   LOCKED              Tresor ist gesperrt (Aktion braucht den Datenschlüssel)
//   THROTTLED           zu viele Fehlversuche, kurz warten
//   NO_DEVICE           Windows-Schutz (DPAPI) nicht verfügbar
//   NO_DEVICE_KEY       kein gespeicherter Geräteschlüssel
//   DEVICE_KEY_INVALID  Geräteschlüssel passt nicht (anderer PC/Windows-Konto, «Local State» fehlt)
//   VERIFY_FAILED       Gegenprobe nach dem Schreiben fehlgeschlagen – nichts wurde ersetzt
//   MISSING             erwartete Datei fehlt (z. B. noch kein Tresor)
//   PASSWORD_REQUIRED   dieser Tresor öffnet sich nur mit Passwort (Mail)

class VaultError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ cause?: unknown, reason?: 'format'|'auth' }} [options]
   *        reason (nur bei CORRUPT): 'auth' = Prüfwert stimmt nicht (falscher Schlüssel oder veränderte Daten),
   *        'format' = Aufbau der Daten ungültig
   */
  constructor(code, message, options) {
    super(message, options && options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'VaultError';
    this.code = code;
    if (options && options.reason) this.reason = options.reason;
  }
}

/** true, wenn e ein VaultError ist (optional mit diesem Code). Funktioniert auch über mehrere Kopien des Kerns. */
function isVaultError(e, code) {
  return !!e && e.name === 'VaultError' && typeof e.code === 'string' && (!code || e.code === code);
}

module.exports = { VaultError, isVaultError };
