'use strict';
// Gemeinsamer Tresor der Electron-Apps von Sphere Interactive (CommonJS, ohne Abhängigkeiten).
//   CommonJS:   const tresor = require('<…>/vendor/sphere-core/electron/vault/index.cjs')
//   ES-Module:  import { createTresor } from '<…>/vendor/sphere-core/electron/vault/index.cjs'
//   TypeScript: import { createTresor } from '<…>/vendor/sphere-core/electron/vault'  (Typen: index.d.ts)
// Nur im Hauptprozess benutzen (braucht node:crypto und Dateizugriff). Kopie in einer App nie von Hand ändern.
// Exporte nur als Kurzform { name } – so erkennt Node sie auch für benannte Importe aus ES-Modulen.

const VAULT_VERSION = '1.0.0';

const { VaultError, isVaultError } = require('./errors.cjs');
const { fromB64, toB64, toB64url, fromB64url, equalBytes, wipe } = require('./bytes.cjs');
const { SCRYPT_DEFAULT, isValidScrypt, checkScrypt, secretBytes, deriveKey } = require('./kdf.cjs');
const { KEY_LEN, seal, open, sealJson, openJson, sealParts, openParts } = require('./aead.cjs');
const { writeFileAtomic, writeFileAtomicSync, readFirstValid, readFirstValidSync, renameRetry, renameRetrySync, cleanupTemps } = require('./atomic.cjs');
const { newDataKey, isWrapBlock, wrapKey, unwrapKey, wrapMatches } = require('./keywrap.cjs');
const {
  RECOVERY_SCHEMES,
  DEFAULT_SCHEME: DEFAULT_RECOVERY_SCHEME,
  RECOVERY_FORMAT_HINT,
  generateRecoveryCode,
  normalizeRecoveryCode,
  recoverySecret,
  formatRecoveryCode,
  recoveryGroup,
  checkRecoveryGroups,
} = require('./recovery.cjs');
const { createDeviceProtection, deviceUsable, protectKey, unprotectKey } = require('./device.cjs');
const { ZENIT_PROFILE, sphereProfile, checkProfile } = require('./profiles.cjs');
const { createTresor } = require('./tresor.cjs');
const {
  MAIL_VAULT_FILE,
  MAIL_WRAP_AAD,
  MAIL_RECOVERY_AAD,
  MAIL_SCRYPT,
  sealMailFile,
  openMailFile,
  mailFileId,
  parseMailMeta,
  createMailVault,
} = require('./format-mail.cjs');
const {
  PLANWERK_FILES,
  readPlanwerkKey,
  writePlanwerkKey,
  planwerkKeyId,
  planwerkWrapRecovery,
  planwerkUnwrapRecovery,
  readPlanwerkRecovery,
  writePlanwerkRecovery,
  sealPlanwerkJson,
  openPlanwerkJson,
  planwerkExportSeal,
  planwerkExportOpen,
  planwerkBundleWrite,
  planwerkBundleHeader,
  planwerkBundleRead,
  planwerkBlobId,
  planwerkBlobSeal,
  planwerkBlobOpen,
} = require('./format-planwerk.cjs');

module.exports = {
  VAULT_VERSION,
  // Fehler
  VaultError,
  isVaultError,
  // Tresor (Zenit-Aufbau, Profil je App)
  createTresor,
  ZENIT_PROFILE,
  sphereProfile,
  checkProfile,
  // Bausteine
  SCRYPT_DEFAULT,
  isValidScrypt,
  checkScrypt,
  secretBytes,
  deriveKey,
  KEY_LEN,
  seal,
  open,
  sealJson,
  openJson,
  sealParts,
  openParts,
  newDataKey,
  isWrapBlock,
  wrapKey,
  unwrapKey,
  wrapMatches,
  writeFileAtomic,
  writeFileAtomicSync,
  readFirstValid,
  readFirstValidSync,
  renameRetry,
  renameRetrySync,
  cleanupTemps,
  // Wiederherstellungsschlüssel
  RECOVERY_SCHEMES,
  DEFAULT_RECOVERY_SCHEME,
  RECOVERY_FORMAT_HINT,
  generateRecoveryCode,
  normalizeRecoveryCode,
  recoverySecret,
  formatRecoveryCode,
  recoveryGroup,
  checkRecoveryGroups,
  // Windows-Schutz (safeStorage)
  createDeviceProtection,
  deviceUsable,
  protectKey,
  unprotectKey,
  // Format von Mail
  MAIL_VAULT_FILE,
  MAIL_WRAP_AAD,
  MAIL_RECOVERY_AAD,
  MAIL_SCRYPT,
  sealMailFile,
  openMailFile,
  mailFileId,
  parseMailMeta,
  createMailVault,
  // Formate von Planwerk
  PLANWERK_FILES,
  readPlanwerkKey,
  writePlanwerkKey,
  planwerkKeyId,
  planwerkWrapRecovery,
  planwerkUnwrapRecovery,
  readPlanwerkRecovery,
  writePlanwerkRecovery,
  sealPlanwerkJson,
  openPlanwerkJson,
  planwerkExportSeal,
  planwerkExportOpen,
  planwerkBundleWrite,
  planwerkBundleHeader,
  planwerkBundleRead,
  planwerkBlobId,
  planwerkBlobSeal,
  planwerkBlobOpen,
  // Hilfen
  fromB64,
  toB64,
  toB64url,
  fromB64url,
  equalBytes,
  wipe,
};
