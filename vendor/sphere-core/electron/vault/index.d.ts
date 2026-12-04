// Typen des gemeinsamen Tresors (electron/vault). Nur im Hauptprozess benutzen.

export declare const VAULT_VERSION: string;

export type VaultErrorCode =
  | 'CORRUPT'
  | 'WRONG_PASSWORD'
  | 'WRONG_RECOVERY'
  | 'BAD_RECOVERY'
  | 'NO_RECOVERY'
  | 'WEAK'
  | 'EXISTS'
  | 'LOCKED'
  | 'THROTTLED'
  | 'NO_DEVICE'
  | 'NO_DEVICE_KEY'
  | 'DEVICE_KEY_INVALID'
  | 'VERIFY_FAILED'
  | 'MISSING'
  | 'PASSWORD_REQUIRED';

export declare class VaultError extends Error {
  constructor(code: VaultErrorCode | string, message: string, options?: { cause?: unknown; reason?: 'format' | 'auth' });
  code: VaultErrorCode | string;
  /** nur bei CORRUPT: 'auth' = Prüfwert falsch (Schlüssel oder Daten), 'format' = Aufbau ungültig */
  reason?: 'format' | 'auth';
  problems?: string[];
}
export declare function isVaultError(e: unknown, code?: VaultErrorCode | string): e is VaultError;

// ------------------------------------------------------------------ Bausteine

export interface ScryptParams {
  name: 'scrypt';
  N: number;
  r: number;
  p: number;
  keyLen: number;
}
export declare const SCRYPT_DEFAULT: Readonly<ScryptParams>;
export declare function isValidScrypt(k: unknown): boolean;
export declare function checkScrypt(k: unknown): ScryptParams;
export declare function secretBytes(secret: string | Uint8Array, normalize?: 'NFC' | 'NFKC'): Buffer;
export declare function deriveKey(secret: string | Uint8Array, salt: Buffer, params: ScryptParams, o?: { normalize?: 'NFC' | 'NFKC' }): Promise<Buffer>;

export declare const KEY_LEN: 32;
export interface SealOptions {
  aad?: string | Uint8Array;
  prefix?: string | Uint8Array;
  what?: string;
}
export declare function seal(key: Buffer, plaintext: string | Uint8Array, o?: SealOptions): Buffer;
export declare function open(key: Buffer, data: Buffer, o?: SealOptions): Buffer;
export declare function sealJson(key: Buffer, value: unknown, o?: SealOptions): Buffer;
export declare function openJson<T = any>(key: Buffer, data: Buffer, o?: SealOptions): T;
export interface SealedParts {
  iv: string;
  tag: string;
  ct: string;
}
export declare function sealParts(key: Buffer, plaintext: string | Uint8Array, aad: string | Uint8Array): SealedParts;
export declare function openParts(key: Buffer, parts: SealedParts, aad: string | Uint8Array, what?: string): Buffer;

export interface WrapBlock {
  kdf: ScryptParams & { salt: string };
  wrapped: SealedParts;
}
export declare function newDataKey(): Buffer;
export declare function isWrapBlock(block: unknown): block is WrapBlock;
export declare function wrapKey(
  dataKey: Buffer,
  secret: string | Uint8Array,
  o: { aad: string; kdf?: ScryptParams; saltLength?: number; normalize?: 'NFC' | 'NFKC' },
): Promise<WrapBlock>;
export declare function unwrapKey(block: WrapBlock, secret: string | Uint8Array, o: { aad: string; normalize?: 'NFC' | 'NFKC' }): Promise<Buffer | null>;
export declare function wrapMatches(block: WrapBlock, secret: string | Uint8Array, dataKey: Buffer, o: { aad: string; normalize?: 'NFC' | 'NFKC' }): Promise<boolean>;

export interface AtomicWriteResult {
  file: string;
  bytes: number;
  backup: 'none' | 'written' | 'kept';
}
export interface AtomicWriteOptions {
  verify?: (bytes: Buffer) => unknown;
  backup?: string | null;
  mode?: number;
  attempts?: number;
}
export declare function writeFileAtomic(file: string, data: string | Uint8Array, o?: AtomicWriteOptions): Promise<AtomicWriteResult>;
export declare function writeFileAtomicSync(file: string, data: string | Uint8Array, o?: AtomicWriteOptions): AtomicWriteResult;
export declare function readFirstValid<T>(files: string[], parse: (bytes: Buffer, file: string) => T | Promise<T>): Promise<{ value: T; file: string; problems: string[] }>;
export declare function readFirstValidSync<T>(files: string[], parse: (bytes: Buffer, file: string) => T): { value: T; file: string; problems: string[] };
export declare function renameRetry(from: string, to: string, attempts?: number): Promise<void>;
export declare function renameRetrySync(from: string, to: string, attempts?: number): void;
export declare function cleanupTemps(file: string, o?: { olderThanMs?: number; now?: number }): number;

// ------------------------------------------------------------------ Wiederherstellungsschlüssel

export type RecoveryScheme = 'zenit' | 'planwerk';
export declare const RECOVERY_SCHEMES: Readonly<Record<RecoveryScheme, Readonly<{ id: RecoveryScheme; alphabet: string; length: number; group: number; secret: 'text' | 'bytes'; bytes?: number }>>>;
export declare const DEFAULT_RECOVERY_SCHEME: 'zenit';
export declare const RECOVERY_FORMAT_HINT: Readonly<Record<RecoveryScheme, string>>;
export declare function generateRecoveryCode(scheme?: RecoveryScheme): string;
export declare function normalizeRecoveryCode(input: unknown, scheme?: RecoveryScheme): string | null;
export declare function recoverySecret(input: unknown, scheme?: RecoveryScheme): string | Buffer | null;
export declare function formatRecoveryCode(input: unknown, scheme?: RecoveryScheme): string | null;
export declare function recoveryGroup(code: string, index: number, scheme?: RecoveryScheme): string | null;
export declare function checkRecoveryGroups(code: string, answers: Array<{ pos: number; value: string }>, scheme?: RecoveryScheme): boolean;

// ------------------------------------------------------------------ Windows-Schutz

export interface DeviceProtection {
  readonly kind: 'async' | 'sync' | 'none';
  available(): boolean;
  encrypt(text: string): Promise<Buffer>;
  decrypt(blob: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}
/** Gerät im Sinne von createTresor (wie die device-Objekte in Zenit). */
export interface DeviceLike {
  available(): boolean | Promise<boolean>;
  encrypt(text: string): Buffer | Uint8Array | Promise<Buffer | Uint8Array>;
  decrypt(blob: Buffer): string | { result: string; shouldReEncrypt?: boolean } | Promise<string | { result: string; shouldReEncrypt?: boolean }>;
}
export declare function createDeviceProtection(safeStorage: unknown, o?: { api?: 'auto' | 'async' | 'sync'; platform?: string }): Promise<DeviceProtection>;
export declare function deviceUsable(device: DeviceLike | null | undefined): Promise<boolean>;
export declare function protectKey(device: DeviceLike, key: Buffer): Promise<Buffer>;
export declare function unprotectKey(device: DeviceLike, blob: Buffer): Promise<{ key: Buffer; shouldReEncrypt: boolean }>;

// ------------------------------------------------------------------ Tresor (Zenit-Aufbau)

export interface TresorProfile {
  id: string;
  files: { header: string; data: string; device: string };
  header: { format: string; version: number; app?: string };
  backup: { format: string; version: number; app?: string };
  magic: string;
  aad: { data: string; wrap: string; recovery: string };
  recovery: RecoveryScheme;
}
export declare const ZENIT_PROFILE: Readonly<TresorProfile>;
export declare function sphereProfile(appId: string): Readonly<TresorProfile>;
export declare function checkProfile(p: unknown): TresorProfile;

export interface UnlockResult<T = any> {
  data: T;
  restoredFromBackup: boolean;
  problems: string[];
}
export interface Tresor<T = any> {
  readonly dir: string;
  readonly profile: TresorProfile;
  exists(): boolean;
  create(password: string, initialData: T): Promise<T>;
  unlock(password: string): Promise<UnlockResult<T>>;
  unlockWithDevice(): Promise<UnlockResult<T>>;
  hasDeviceKey(): boolean;
  deviceAvailable(): boolean;
  setRemember(on: boolean): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
  verifyPassword(password: string): Promise<true>;
  recoveryInfo(): { exists: boolean; createdAt?: string | null };
  setRecovery(code: string): Promise<{ exists: boolean; createdAt?: string | null }>;
  removeRecovery(): Promise<{ exists: boolean; createdAt?: string | null }>;
  unlockWithRecovery(code: string, newPassword: string): Promise<UnlockResult<T>>;
  save(data: T): Promise<void>;
  flush(): Promise<void>;
  lock(): void;
  isUnlocked(): boolean;
  exportBackup(targetFile: string, data: T): Promise<void>;
  readBackup(file: string, passwordOrRecoveryCode: string): Promise<T>;
}
export declare function createTresor<T = any>(o: {
  dir: string;
  profile: TresorProfile;
  device?: DeviceLike | null;
  kdf?: ScryptParams;
  minPasswordLength?: number;
  now?: () => Date;
}): Tresor<T>;

// ------------------------------------------------------------------ Format von Mail

export declare const MAIL_VAULT_FILE: 'vault.json';
export declare const MAIL_WRAP_AAD: string;
export declare const MAIL_RECOVERY_AAD: string;
export declare const MAIL_SCRYPT: Readonly<ScryptParams>;
export declare function sealMailFile(key: Buffer, name: string, plain: Uint8Array): Buffer;
export declare function openMailFile(key: Buffer, name: string, data: Buffer): Buffer;
export declare function mailFileId(key: Buffer, name: string): string;
export declare function parseMailMeta(buf: Buffer | string): any;
export interface MailVaultStatus {
  initialized: boolean;
  unlocked: boolean;
  mode: 'device' | 'password' | null;
  deviceProtection: boolean;
  blockedForMs: number;
  recovery: boolean;
}
export interface MailVault {
  readonly dir: string;
  init(): Promise<MailVaultStatus>;
  status(): MailVaultStatus;
  deviceProtectionAvailable(): boolean;
  create(password?: string): Promise<MailVaultStatus>;
  unlockDevice(): Promise<MailVaultStatus>;
  unlockPassword(password: string): Promise<MailVaultStatus>;
  setPassword(newPassword: string, currentPassword?: string): Promise<MailVaultStatus>;
  removePassword(currentPassword: string): Promise<MailVaultStatus>;
  lock(): void;
  encrypt(name: string, plain: Uint8Array): Buffer;
  decrypt(name: string, data: Buffer): Buffer;
  fileId(name: string): string;
  recoveryInfo(): { exists: boolean; createdAt?: string | null };
  setRecovery(code: string): Promise<{ exists: boolean; createdAt?: string | null }>;
  removeRecovery(): Promise<{ exists: boolean; createdAt?: string | null }>;
  unlockWithRecovery(code: string, newPassword?: string): Promise<MailVaultStatus>;
  removeFiles(): void;
}
export declare function createMailVault(dir: string, safe: DeviceLike | null, o?: { kdf?: ScryptParams; now?: () => Date }): MailVault;

// ------------------------------------------------------------------ Formate von Planwerk

export declare const PLANWERK_FILES: Readonly<{ key: 'key.bin'; rawKey: 'key.raw'; recovery: 'key-recovery.json' }>;
export interface PlanwerkRecoveryWrap {
  v: 1;
  kdf: 'scrypt';
  logN: number;
  r: number;
  p: number;
  salt: string;
  iv: string;
  tag: string;
  wrapped: string;
  keyId: string;
  createdAt: number;
}
export declare function readPlanwerkKey(dir: string, device: DeviceLike | null): Promise<{ key: Buffer; protected: boolean } | null>;
export declare function writePlanwerkKey(dir: string, key: Buffer, device: DeviceLike | null): Promise<{ protected: boolean }>;
export declare function planwerkKeyId(dataKey: Buffer): string;
export declare function planwerkWrapRecovery(dataKey: Buffer, code: string | Buffer, o?: { now?: () => number }): Promise<PlanwerkRecoveryWrap>;
export declare function planwerkUnwrapRecovery(wrap: PlanwerkRecoveryWrap, code: string | Buffer): Promise<Buffer>;
export declare function readPlanwerkRecovery(dir: string): PlanwerkRecoveryWrap | null;
export declare function writePlanwerkRecovery(dir: string, wrap: PlanwerkRecoveryWrap): Promise<void>;
export declare function sealPlanwerkJson(obj: unknown, key: Buffer, name: string): Buffer;
export declare function openPlanwerkJson<T = any>(buf: Buffer, key: Buffer, name: string): T;
export declare function planwerkExportSeal(obj: unknown, password: string): Promise<Buffer>;
export declare function planwerkExportOpen<T = any>(buf: Buffer, password: string): Promise<T>;
export declare function planwerkBundleWrite(data: any, o: { key: Buffer; recovery?: PlanwerkRecoveryWrap | null; now?: () => number }): Buffer;
export declare function planwerkBundleHeader(buf: Buffer): { header: any; headerBytes: Buffer; rest: Buffer };
export declare function planwerkBundleRead<T = any>(buf: Buffer, o?: { key?: Buffer | null; unlock?: ((header: any) => Buffer | Promise<Buffer>) | null }): Promise<{ header: any; data: T; key: Buffer }>;
export declare function planwerkBlobId(saltB64: string, content: Uint8Array): string;
export declare function planwerkBlobSeal(content: Uint8Array, mime: string, key: Buffer, id: string): Buffer;
export declare function planwerkBlobOpen(raw: Buffer, key: Buffer, id: string): { mime: string; data: Buffer };

// ------------------------------------------------------------------ Hilfen

export declare function fromB64(s: unknown, o?: { len?: number; min?: number; max?: number; what?: string }): Buffer;
export declare function toB64(b: Uint8Array): string;
export declare function toB64url(b: Uint8Array): string;
export declare function fromB64url(s: unknown, what?: string): Buffer;
export declare function equalBytes(a: unknown, b: unknown): boolean;
export declare function wipe(...bufs: unknown[]): void;
