'use strict';

// Zentrale Konstanten. UPDATE_REPO muss ein öffentliches GitHub-Repo sein,
// dessen Releases die signierte latest.json, die portable .exe und den
// Installer enthalten. Ab 1.2.0 liegen Downloads und Updates im eigenen Repo
// «planwerk-releases» (bis 1.1.0 im Code-Repo «planwerk»).
module.exports = Object.freeze({
  APP_ID: 'ch.sphere-interactive.planwerk',
  APP_NAME: 'Planwerk',
  UPDATE_REPO: '2014patrick/planwerk-releases',
  // Kennung für den gemeinsamen Update-Kern (Helfer-Schalter «--planwerk-update-helfer=»,
  // Protokoll %TEMP%\planwerk-update.log). Nie ändern: die alte Version startet die neue damit.
  UPDATE_APP_ID: 'planwerk',
  DEFAULT_PORT: 47800,
  // 2: Echtzeit-Notizen (Yjs), Dateien, Übertragung in Portionen
  PROTOCOL_VERSION: 2,
  // Maximale Grösse einer einzelnen Netzwerknachricht. Grössere Inhalte
  // (z. B. der Gesamtstand beim Verbinden) werden in Portionen gesendet.
  MAX_MESSAGE_BYTES: 4 * 1024 * 1024,
  FRAGMENT_CHARS: 512 * 1024,
  // Dateien werden in Stücken à 512 KB übertragen.
  BLOB_CHUNK_BYTES: 512 * 1024,
  // Gültigkeit eines Einladungscodes.
  INVITE_TTL_MS: 30 * 60 * 1000,
  // Update-Prüfung alle 6 Stunden.
  UPDATE_INTERVAL_MS: 6 * 60 * 60 * 1000,
});
