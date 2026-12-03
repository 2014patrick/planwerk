'use strict';
// Echtzeit-Notizen, Dateien, grosse Stände und Offline-Lesen über das Netzwerk.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Workspace, createWorkspaceData, repairWorkspace } = require('../electron/model');
const { HostServer } = require('../electron/host');
const { pair, RemoteWorkspace } = require('../electron/client');
const { RemoteCache } = require('../electron/remote-cache');
const { NoteDocs } = require('../electron/notedocs');
const { BlobStore } = require('../electron/blobs');
const { Y, FIELD, docToYDoc } = require('../electron/ydoc');
const { generateHostCertificate, buildConnectionString } = require('../electron/net-util');

const PORT = 47931;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return true; await wait(20); }
  throw new Error('timeout');
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-sync-'));

async function setup() {
  const data = repairWorkspace(createWorkspaceData('Patrick'));
  data.settings.requireApproval = false;
  let host;
  const ws = new Workspace(data, {
    onChange: (aff) => host && host.broadcast(aff),
    isOnline: (id) => host && host.isOnline(id),
    hasBlob: (id) => blobs.has(id),
  });
  const blobs = new BlobStore({ dir: tmp(), key: crypto.randomBytes(32), salt: data.blobSalt });
  const notes = new NoteDocs({ workspace: ws, persistDelay: 20 });
  const cert = await generateHostCertificate();
  host = new HostServer({ workspace: ws, notes, blobs, appVersion: 'test', onJoinRequest: async () => true });
  await host.start({ port: PORT, key: cert.key, cert: cert.cert });
  const join = async (role = 'editor', name = 'Max') => {
    const inv = ws.createInvite(role);
    const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: inv.token });
    return pair({ connectionString: code, userName: name, deviceName: name + '-PC' });
  };
  return { ws, host, notes, blobs, join, close: async () => { notes.close(); await host.stop(); } };
}

/** Ein Editor auf einem Gerät: eigenes Y.Doc, verbunden über RemoteWorkspace. */
async function editorOn(remote, noteId) {
  const doc = new Y.Doc();
  const resets = [];
  const r = await remote.openNote(noteId, {
    update: (u) => Y.applyUpdate(doc, u, 'remote'),
    state: (s) => Y.applyUpdate(doc, s, 'remote'),
    reset: (why) => resets.push(why),
  });
  Y.applyUpdate(doc, r.state, 'remote');
  doc.on('update', (u, origin) => { if (origin !== 'remote') remote.noteUpdate(noteId, u); });
  const typeAt = (text) => {
    const t = new Y.XmlText();
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [t]);
    doc.getXmlFragment(FIELD).insert(0, [p]);
    t.insert(0, text);
  };
  const text = () => JSON.stringify(doc.getXmlFragment(FIELD).toJSON());
  return { doc, typeAt, text, resets, live: r.live };
}

test('Zwei Personen bearbeiten dieselbe Notiz gleichzeitig', async () => {
  const s = await setup();
  try {
    const nb = Object.values(s.ws.data.notebooks)[0];
    s.ws.apply({ type: 'notebook.setAccess', notebookId: nb.id, access: { mode: 'all' } }, s.ws.ownerActor());
    const note = Object.values(s.ws.data.notes).find((n) => n.notebookId === nb.id) || Object.values(s.ws.data.notes)[0];
    if (note.notebookId !== nb.id) s.ws.apply({ type: 'note.update', noteId: note.id, patch: { notebookId: nb.id } }, s.ws.ownerActor());
    const a = new RemoteWorkspace(await s.join('editor', 'Max'));
    const b = new RemoteWorkspace(await s.join('editor', 'Lea'));
    a.start(); b.start();
    await until(() => a.status === 'online' && b.status === 'online');
    const ea = await editorOn(a, note.id);
    const eb = await editorOn(b, note.id);
    // Host selbst hat die Notiz auch offen
    const host = new Y.Doc();
    Y.applyUpdate(host, s.notes.subscribe(note.id, 'local', { update: (u) => Y.applyUpdate(host, u) }));
    ea.typeAt('Von Max');
    eb.typeAt('Von Lea');
    await until(() => ea.text().includes('Von Lea') && eb.text().includes('Von Max'));
    await until(() => JSON.stringify(host.getXmlFragment(FIELD).toJSON()).includes('Von Lea'));
    assert.strictEqual(ea.text(), eb.text(), 'beide sehen dasselbe – nichts überschrieben');
    await until(() => /Von Max/.test(s.ws.data.notes[note.id].text) && /Von Lea/.test(s.ws.data.notes[note.id].text));
    assert.match(s.ws.data.notes[note.id].updatedByName, /Max|Lea/);
    // Leser kann nicht schreiben → Gerät wird zurückgesetzt
    const devB = Object.values(s.ws.data.devices).find((d) => d.userName === 'Lea');
    s.ws.updateDevice(devB.id, { role: 'viewer' });
    eb.typeAt('Darf nicht');
    await until(() => eb.resets.length === 1);
    assert.ok(!s.ws.data.notes[note.id].text.includes('Darf nicht'));
    // Freigabe entziehen → Abo endet
    s.ws.apply({ type: 'notebook.setAccess', notebookId: nb.id, access: { mode: 'private' } }, s.ws.ownerActor());
    await until(() => ea.resets.includes('access'));
    a.stop(); b.stop();
  } finally { await s.close(); }
});

test('Grosser Stand wird in Portionen übertragen', async () => {
  const s = await setup();
  try {
    const owner = s.ws.ownerActor();
    const pid = s.ws.apply({ type: 'project.create', title: 'Gross', template: 'simple' }, owner).result.id;
    const desc = 'x'.repeat(9000);
    for (let i = 0; i < 400; i++) s.ws.apply({ type: 'task.create', projectId: pid, title: `Aufgabe ${i}`, description: desc }, owner);
    s.ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'all' } }, owner);
    assert.ok(JSON.stringify(s.ws.data.projects[pid]).length > 3 * 1024 * 1024, 'mehr als 3 MB');
    const r = new RemoteWorkspace(await s.join());
    r.start();
    await until(() => r.view && r.view.projects[pid] && Object.keys(r.view.projects[pid].tasks).length === 400, 8000);
    // Änderung an einem grossen Projekt kommt ebenfalls an (Delta in Portionen)
    s.ws.apply({ type: 'task.create', projectId: pid, title: 'Nachzügler' }, owner);
    await until(() => Object.values(r.view.projects[pid].tasks).some((t) => t.title === 'Nachzügler'), 8000);
    r.stop();
  } finally { await s.close(); }
});

test('Anhänge: hochladen, anhängen, nur mit Freigabe laden', async () => {
  const s = await setup();
  try {
    const owner = s.ws.ownerActor();
    const pid = Object.values(s.ws.data.projects).find((p) => !p.inbox).id;
    const tid = s.ws.data.projects[pid].sections[0].taskIds[0];
    s.ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'all' } }, owner);
    const cacheDir = tmp();
    const profile = await s.join();
    const r = new RemoteWorkspace(profile, { cache: new RemoteCache({ dir: cacheDir, key: crypto.randomBytes(32), connId: profile.id }) });
    r.start();
    await until(() => r.status === 'online');
    const file = crypto.randomBytes(1300 * 1024); // 3 Portionen
    const blob = await r.putBlob(file, 'application/pdf');
    assert.ok(s.blobs.has(blob), 'beim Host gespeichert');
    assert.ok(s.blobs.get(blob).data.equals(file));
    await r.op({ type: 'attachment.add', projectId: pid, taskId: tid, blob, name: 'Plan EG.pdf', size: file.length, mime: 'application/pdf' });
    assert.strictEqual(s.ws.data.projects[pid].tasks[tid].attachments[0].name, 'Plan EG.pdf');
    await assert.rejects(r.op({ type: 'attachment.add', projectId: pid, taskId: tid, blob: 'X'.repeat(32), name: 'x', size: 1, mime: 'text/plain' }), /nicht gefunden/);
    // Zweites Gerät ohne Zwischenspeicher lädt die Datei vom Host
    const r2 = new RemoteWorkspace(await s.join('viewer', 'Lea'));
    r2.start();
    await until(() => r2.status === 'online');
    const got = await r2.getBlob(blob);
    assert.ok(got.data.equals(file));
    // Ohne Freigabe: keine Datei, auch wenn die ID bekannt ist
    s.ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'private' } }, owner);
    await wait(100);
    const r3 = new RemoteWorkspace(await s.join('editor', 'Eve'));
    r3.start();
    await until(() => r3.status === 'online');
    await assert.rejects(r3.getBlob(blob), /nicht gefunden/);
    // Leser dürfen nichts hochladen
    await assert.rejects(r2.putBlob(Buffer.from('x'), 'text/plain'), /Leserechte/);
    r.stop(); r2.stop(); r3.stop();
  } finally { await s.close(); }
});

test('Ohne Host: letzter Stand bleibt lesbar (verschlüsselter Zwischenspeicher)', async () => {
  const s = await setup();
  const cacheDir = tmp();
  const key = crypto.randomBytes(32);
  let profile;
  let noteId;
  try {
    const owner = s.ws.ownerActor();
    const nb = Object.values(s.ws.data.notebooks)[0];
    noteId = s.ws.apply({ type: 'note.create', notebookId: nb.id, title: 'Baustelle Huber', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Zugang über Garage' }] }] } }, owner).result.id;
    s.ws.apply({ type: 'notebook.setAccess', notebookId: nb.id, access: { mode: 'all' } }, owner);
    const pid = Object.values(s.ws.data.projects).find((p) => !p.inbox).id;
    s.ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'all' } }, owner);
    profile = await s.join();
    const r = new RemoteWorkspace(profile, { cache: new RemoteCache({ dir: cacheDir, key, connId: profile.id }) });
    r.start();
    await until(() => r.status === 'online');
    await until(() => !!r.cache.loadNote(noteId), 6000); // Hintergrund-Abgleich für offline
    r.stop();
  } finally { await s.close(); }
  // Host ist aus – neuer Start des Geräts
  const offline = new RemoteWorkspace(profile, { cache: new RemoteCache({ dir: cacheDir, key, connId: profile.id }) });
  assert.ok(offline.view, 'Stand aus dem Zwischenspeicher');
  assert.ok(Object.values(offline.view.projects).length >= 1);
  const ed = await editorOn(offline, noteId);
  assert.strictEqual(ed.live, false);
  assert.match(ed.text(), /Zugang über Garage/);
  // Mit falschem Schlüssel ist nichts lesbar
  const wrong = new RemoteWorkspace(profile, { cache: new RemoteCache({ dir: cacheDir, key: crypto.randomBytes(32), connId: profile.id }) });
  assert.strictEqual(wrong.view, null);
  // Zugriff entzogen → Zwischenspeicher wird gelöscht
  const cache = new RemoteCache({ dir: cacheDir, key, connId: profile.id });
  cache.wipe();
  assert.ok(!fs.existsSync(cacheDir));
  assert.ok(docToYDoc);
});
