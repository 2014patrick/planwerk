'use strict';

// Zentrale Konstanten. UPDATE_REPO muss ein öffentliches GitHub-Repo sein,
// dessen Releases die signierte latest.json + portable .exe enthalten.
module.exports = Object.freeze({
  APP_ID: 'ch.sphere-interactive.planwerk',
  APP_NAME: 'Planwerk',
  UPDATE_REPO: '2014patrick/planwerk',
  DEFAULT_PORT: 47800,
  PROTOCOL_VERSION: 1,
  // Maximale Grösse einer einzelnen Netzwerknachricht (Notizen mit Bildern).
  MAX_MESSAGE_BYTES: 16 * 1024 * 1024,
  // Gültigkeit eines Einladungscodes.
  INVITE_TTL_MS: 30 * 60 * 1000,
  // Update-Prüfung alle 6 Stunden.
  UPDATE_INTERVAL_MS: 6 * 60 * 60 * 1000,
});
