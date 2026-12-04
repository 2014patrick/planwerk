'use strict';
/**
 * Rückweg-Prüfung des Tresors: Planwerk 1.2.0 (echter Code aus test/fixtures/planwerk-1.2.0) ↔ diese Version
 * (Tresor-Kern). Ein Datenordner wird abwechselnd von beiden Versionen geöffnet, geändert und gespeichert:
 *
 *   1.2.0 legt an  →  diese Version öffnet, ändert, schreibt alles neu (Schlüssel, Hülle, Dateien, Anhang,
 *   Journal, Sicherung, lokale Einstellungen)  →  1.2.0 öffnet wieder  →  1.2.0 ändert  →  diese Version öffnet.
 *
 * safeStorage: unter Node eine Nachbildung (synchrone Schnittstelle wie Electron), in Electron die echte
 * (unter Windows DPAPI) – test/electron/tresor-rueckweg.js. Ergebnis: Liste der geprüften Schritte.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const ALT = path.join(ROOT, 'test', 'fixtures', 'planwerk-1.2.0');
const alt = {
  keys: require(path.join(ALT, 'keys.js')),
  secure: require(path.join(ALT, 'secure-file.js')),
  storage: require(path.join(ALT, 'storage.js')),
  blobs: require(path.join(ALT, 'blobs.js')),
  export: require(path.join(ALT, 'export.js')),
  schluessel: require(path.join(ALT, 'schluessel.js')),
};
const neu = {
  keys: require(path.join(ROOT, 'electron', 'keys.js')),
  secure: require(path.join(ROOT, 'electron', 'secure-file.js')),
  storage: require(path.join(ROOT, 'electron', 'storage.js')),
  blobs: require(path.join(ROOT, 'electron', 'blobs.js')),
  export: require(path.join(ROOT, 'electron', 'export.js')),
  schluessel: require(path.join(ROOT, 'electron', 'schluessel.js')),
};
const V = require(path.join(ROOT, 'vendor', 'sphere-core', 'electron', 'vault', 'index.cjs'));
const { Workspace, createWorkspaceData, repairWorkspace } = require(path.join(ROOT, 'electron', 'model.js'));

const hasData = (dir) => fs.existsSync(path.join(dir, 'core.sbx')) || fs.existsSync(path.join(dir, 'workspace.sbx'));
const readWrap = (dir) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'key-recovery.json'), 'utf8')); } catch { return null; }
};

/** Nachbildung von Electron safeStorage (synchrone Schnittstelle). Kein Schutz – nur für Tests. */
function fakeSafeStorage({ available = true, prefix = 'TEST-DPAPI:' } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => {
      if (!available) throw new Error('Encryption is not available.');
      return Buffer.from(prefix + s);
    },
    decryptString: (b) => {
      const t = Buffer.from(b).toString('utf8');
      if (!t.startsWith(prefix)) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      return t.slice(prefix.length);
    },
  };
}

function addTask(ws, title, extra = {}) {
  const proj = Object.values(ws.data.projects).find((p) => !p.inbox && !p.archived);
  return { projectId: proj.id, taskId: ws.apply({ type: 'task.create', projectId: proj.id, title, ...extra }, ws.ownerActor()).result.id };
}

const titles = (data) => new Set(Object.values(data.projects).flatMap((p) => Object.values(p.tasks).map((t) => t.title)));

/**
 * @param {object} o
 * @param {string} o.dir            leerer Datenordner
 * @param {object} o.safeStorage    Electron safeStorage oder fakeSafeStorage()
 * @param {string} [o.platform]     an createDeviceProtection (Nachbildung: 'win32')
 * @param {boolean} [o.expectProtected] key.bin (Windows-Schutz) statt key.raw erwartet
 */
async function tresorRueckweg({ dir, safeStorage, platform = process.platform, expectProtected = true }) {
  const steps = [];
  const step = (name) => steps.push(name);
  fs.mkdirSync(dir, { recursive: true });

  // ---------------------------------------------------------------- 1) Planwerk 1.2.0 legt an
  const s120 = alt.schluessel({ DATA_DIR: dir, safeStorage, hasData });
  const k1 = s120.loadKey();
  assert.strictEqual(k1.protected, expectProtected, '1.2.0: Windows-Schutz');
  assert.strictEqual(fs.existsSync(path.join(dir, expectProtected ? 'key.bin' : 'key.raw')), true);
  const code1 = alt.keys.newRecoveryCode();
  alt.secure.writeAtomic(path.join(dir, 'key-recovery.json'), Buffer.from(JSON.stringify(alt.keys.wrapKey(k1.key, code1.bytes), null, 2)));
  let st = new alt.storage.WorkspaceStorage({ dir, key: k1.key, recoveryWrap: () => readWrap(dir) });
  let { data } = st.load(() => createWorkspaceData('Anna'));
  repairWorkspace(data);
  let ws = new Workspace(data, { onChange: (aff) => st.markAffected(aff) });
  st.data = ws.data;
  const t120 = addTask(ws, 'Von 1.2.0 – Schemas prüfen ä', { due: '2026-12-10', time: '07:30' });
  const blobs120 = new alt.blobs.BlobStore({ dir: path.join(dir, 'blobs'), key: k1.key, salt: ws.data.blobSalt });
  const blobA = blobs120.put(Buffer.from('Anhang aus 1.2.0 – Grüezi'), 'text/plain');
  ws.apply({ type: 'attachment.add', projectId: t120.projectId, taskId: t120.taskId, blob: blobA, name: 'a.txt', size: 26, mime: 'text/plain' }, ws.ownerActor());
  st.flush();
  st.backupDaily(true);
  new alt.secure.SecureStore({ file: path.join(dir, 'local.sbx'), key: k1.key, name: 'local' }).saveNow({ ui: { theme: 'light' }, integrations: { zenit: { enabled: true } } });
  step('1.2.0 legt an (Schlüssel, Hülle, Dateien, Anhang, Sicherung, lokale Einstellungen)');

  // ---------------------------------------------------------------- 2) diese Version öffnet, ändert, schreibt
  const store = neu.schluessel.createKeyStore({ dir, safeStorage, hasData, platform });
  const k2 = await store.loadKey();
  assert.ok(k2.key.equals(k1.key), 'neu: Schlüssel aus 1.2.0 gelesen');
  assert.strictEqual(k2.protected, expectProtected);
  st = new neu.storage.WorkspaceStorage({ dir, key: k2.key, recoveryWrap: () => readWrap(dir) });
  ({ data } = await st.load(() => { throw new Error('darf nicht neu anlegen'); }));
  repairWorkspace(data);
  assert.ok(titles(data).has('Von 1.2.0 – Schemas prüfen ä'), 'neu: Aufgabe aus 1.2.0');
  ws = new Workspace(data, { onChange: (aff) => st.markAffected(aff) });
  st.data = ws.data;
  const blobsNeu = new neu.blobs.BlobStore({ dir: path.join(dir, 'blobs'), key: k2.key, salt: ws.data.blobSalt });
  assert.strictEqual(blobsNeu.get(blobA).data.toString(), 'Anhang aus 1.2.0 – Grüezi', 'neu: Anhang aus 1.2.0');
  const bundle120 = st.listBackups()[0];
  const b1 = await neu.storage.readBundle(bundle120, { unlock: (h) => neu.keys.unwrapKey(h.recovery, code1.code) });
  assert.ok(b1.key.equals(k1.key), 'neu: Sicherung aus 1.2.0 mit dem Wiederherstellungsschlüssel geöffnet');
  assert.ok((await neu.keys.unwrapKey(readWrap(dir), code1.code)).equals(k1.key), 'neu: Hülle aus 1.2.0');
  const local = new neu.secure.SecureStore({ file: path.join(dir, 'local.sbx'), key: k2.key, name: 'local' });
  assert.strictEqual(local.load(() => null).ui.theme, 'light', 'neu: lokale Einstellungen aus 1.2.0');
  step('diese Version öffnet alles aus 1.2.0 (Schlüssel, Dateien, Anhang, Sicherung, Hülle)');
  // Ändern: zwei Projekte auf einmal (Journal), neuer Anhang, neue Hülle, Schlüssel neu gebunden (wie nach einer
  // Wiederherstellung), neue Sicherung, lokale Einstellungen
  const tNeu = addTask(ws, 'Von 1.3 – Termin in Zenit', { due: '2026-12-11' });
  const inbox = Object.values(ws.data.projects).find((p) => p.inbox);
  ws.apply({ type: 'task.move', projectId: t120.projectId, taskId: t120.taskId, toProjectId: inbox.id }, ws.ownerActor());
  const blobB = blobsNeu.put(Buffer.from('Anhang aus 1.3 ✓'), 'text/plain');
  ws.apply({ type: 'attachment.add', projectId: tNeu.projectId, taskId: tNeu.taskId, blob: blobB, name: 'b.txt', size: 18, mime: 'text/plain' }, ws.ownerActor());
  assert.ok(st.flush() >= 2, 'mehrere Dateien auf einmal (mit Journal)');
  const code2 = neu.keys.newRecoveryCode();
  await V.writePlanwerkRecovery(dir, await neu.keys.wrapKey(k2.key, code2.code));
  await store.storeKey(k2.key);
  assert.ok(st.backupDaily(true), 'neu: Sicherung geschrieben');
  local.saveNow({ ui: { theme: 'dark' }, integrations: { zenit: { enabled: true, onlyMine: true } } });
  step('diese Version ändert und schreibt alles neu (Journal, Anhang, Hülle, key.bin, Sicherung, Einstellungen)');

  // ---------------------------------------------------------------- 3) zurück auf 1.2.0
  const k3 = alt.schluessel({ DATA_DIR: dir, safeStorage, hasData }).loadKey();
  assert.ok(k3.key.equals(k1.key), '1.2.0: key.bin der neuen Version gelesen');
  st = new alt.storage.WorkspaceStorage({ dir, key: k3.key, recoveryWrap: () => readWrap(dir) });
  ({ data } = st.load(() => { throw new Error('darf nicht neu anlegen'); }));
  repairWorkspace(data);
  assert.ok(titles(data).has('Von 1.3 – Termin in Zenit'), '1.2.0: Aufgabe der neuen Version');
  assert.ok(data.projects[inbox.id].tasks[t120.taskId], '1.2.0: verschobene Aufgabe am neuen Ort');
  assert.ok(!data.projects[t120.projectId].tasks[t120.taskId], '1.2.0: … und nicht mehr am alten');
  const blobsAlt = new alt.blobs.BlobStore({ dir: path.join(dir, 'blobs'), key: k3.key, salt: data.blobSalt });
  assert.strictEqual(blobsAlt.get(blobB).data.toString(), 'Anhang aus 1.3 ✓', '1.2.0: Anhang der neuen Version');
  assert.ok(alt.keys.unwrapKey(readWrap(dir), code2.code).equals(k1.key), '1.2.0: Hülle der neuen Version');
  assert.throws(() => alt.keys.unwrapKey(readWrap(dir), code1.code), /passt nicht/, 'alter Code passt nicht mehr zur neuen Hülle');
  const bundleNeu = st.listBackups()[0];
  assert.ok(alt.storage.readBundle(bundleNeu, { unlock: (h) => alt.keys.unwrapKey(h.recovery, code2.code) }).key.equals(k1.key), '1.2.0: Sicherung der neuen Version');
  assert.strictEqual(new alt.secure.SecureStore({ file: path.join(dir, 'local.sbx'), key: k3.key, name: 'local' }).load(() => null).integrations.zenit.onlyMine, true, '1.2.0: Einstellungen');
  step('1.2.0 liest alles, was diese Version geschrieben hat');
  // 1.2.0 ändert nochmals – inklusive abgebrochenem Speichern (Journal bleibt liegen)
  ws = new Workspace(data, { onChange: (aff) => st.markAffected(aff) });
  st.data = ws.data;
  const tAlt2 = addTask(ws, 'Wieder 1.2.0');
  const entries = [`p:${tAlt2.projectId}`, 'core'].map((k) => ({ k, v: st.entity(k) }));
  alt.secure.writeAtomic(st.journalFile, alt.secure.encryptJson({ at: Date.now(), entries }, k3.key, 'journal'));
  st.dirty.clear();
  clearTimeout(st.timer);
  st.timer = null;
  step('1.2.0 ändert und «stürzt ab» (Journal liegt noch)');

  // ---------------------------------------------------------------- 4) wieder diese Version
  const store2 = neu.schluessel.createKeyStore({ dir, safeStorage, hasData, platform });
  const k4 = await store2.loadKey();
  assert.ok(k4.key.equals(k1.key));
  st = new neu.storage.WorkspaceStorage({ dir, key: k4.key });
  ({ data } = await st.load(() => { throw new Error('darf nicht neu anlegen'); }));
  assert.ok(titles(data).has('Wieder 1.2.0'), 'neu: holt das Journal von 1.2.0 nach');
  assert.ok(!fs.existsSync(st.journalFile), 'Journal danach weg');
  step('diese Version holt das Journal von 1.2.0 nach');

  // ---------------------------------------------------------------- 5) Passwort-Sicherungen
  const exportFile = path.join(dir, '..', `${path.basename(dir)}-sicherung.planwerk`);
  neu.export.writeExport(exportFile, { workspace: data, hostCert: null }, blobsNeu, 'export-passwort-1');
  const seen = [];
  const head = alt.export.readExport(exportFile, 'export-passwort-1', (id) => seen.push(id));
  assert.strictEqual(head.kind, 'planwerk-backup');
  assert.ok(seen.includes(blobA) && seen.includes(blobB), '1.2.0: Anhänge in der Sicherung');
  const v1 = path.join(dir, '..', `${path.basename(dir)}-format1.planwerk`);
  fs.writeFileSync(v1, alt.secure.exportEncrypt({ kind: 'planwerk-backup', version: 1, workspace: { name: 'Alt' } }, 'export-passwort-2'));
  assert.strictEqual((await neu.export.readExport(v1, 'export-passwort-2')).workspace.name, 'Alt', 'neu: Format 1 (Planwerk 1.0)');
  await assert.rejects(() => neu.export.readExport(v1, 'falsches-passwort'), /Falsches Passwort/);
  step('Passwort-Sicherungen in beide Richtungen (Format 2 und das alte Format 1)');
  return { steps };
}

module.exports = { tresorRueckweg, fakeSafeStorage, ALT };
