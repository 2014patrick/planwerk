'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WorkspaceStorage, readBundle, readFolder } = require('../electron/storage');
const { BlobStore } = require('../electron/blobs');
const keys = require('../electron/keys');
const { encryptJson, writeAtomic } = require('../electron/secure-file');
const { Workspace, createWorkspaceData, repairWorkspace } = require('../electron/model');
const { NoteDocs } = require('../electron/notedocs');
const { Y, docToYDoc, FIELD } = require('../electron/ydoc');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-st-'));
const KEY = crypto.randomBytes(32);

async function open(dir, key = KEY) {
  const st = new WorkspaceStorage({ dir, key });
  const { data } = await st.load(() => createWorkspaceData('Patrick'));
  const ws = new Workspace(repairWorkspace(data), { onChange: (aff) => st.markAffected(aff) });
  return { st, ws };
}

test('Aufgeteilter Speicher: nur geänderte Dateien werden geschrieben', async () => {
  const dir = tmp();
  const { st, ws } = await open(dir);
  st.flush();
  assert.ok(fs.existsSync(path.join(dir, 'core.sbx')));
  const pfiles = fs.readdirSync(path.join(dir, 'p'));
  assert.strictEqual(pfiles.length, 2);
  const proj = Object.values(ws.data.projects).find((p) => !p.inbox);
  const other = Object.values(ws.data.projects).find((p) => p.inbox);
  const otherFile = path.join(dir, 'p', `${other.id}.sbx`);
  const before = fs.readFileSync(otherFile);
  ws.apply({ type: 'task.create', projectId: proj.id, title: 'Neu' }, ws.ownerActor());
  const written = st.flush();
  assert.strictEqual(written, 1, 'nur die Projektdatei');
  assert.ok(fs.readFileSync(otherFile).equals(before), 'anderes Projekt unverändert');
  const again = await open(dir);
  assert.ok(Object.values(again.ws.data.projects[proj.id].tasks).some((t) => t.title === 'Neu'));
});

test('Journal: abgebrochenes Speichern wird beim Start nachgeholt', async () => {
  const dir = tmp();
  const { st, ws } = await open(dir);
  const a = Object.values(ws.data.projects).find((p) => !p.inbox);
  const b = Object.values(ws.data.projects).find((p) => p.inbox);
  const tid = a.sections[0].taskIds[0];
  ws.apply({ type: 'task.move', projectId: a.id, taskId: tid, toProjectId: b.id }, ws.ownerActor());
  // «Absturz» simulieren: Journal schreiben, aber nur die erste Datei aktualisieren
  const entries = [`p:${a.id}`, `p:${b.id}`].map((k) => ({ k, v: st.entity(k) }));
  writeAtomic(st.journalFile, encryptJson({ entries }, KEY, 'journal'));
  writeAtomic(path.join(dir, 'p', `${a.id}.sbx`), encryptJson(entries[0].v, KEY, entries[0].k));
  st.dirty.clear();
  clearTimeout(st.timer); st.timer = null;
  const again = await open(dir);
  assert.ok(!again.ws.data.projects[a.id].tasks[tid], 'aus Quelle entfernt');
  assert.ok(again.ws.data.projects[b.id].tasks[tid], 'im Ziel vorhanden – nichts verloren');
  assert.ok(!fs.existsSync(path.join(dir, 'journal.sbx')));
});

test('Alte Datenablage (1.0.x) wird übernommen und Bilder ausgelagert', async () => {
  const dir = tmp();
  const data = createWorkspaceData('Patrick');
  const nb = Object.keys(data.notebooks)[0];
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a6a60000000049454e44ae426082', 'hex');
  data.notes.n_alt = {
    id: 'n_alt', notebookId: nb, title: 'Mit Bild', text: 'Bild', tags: [], pinned: false, trashed: false, trashedAt: null,
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bild' }] }, { type: 'image', attrs: { src: `data:image/png;base64,${png.toString('base64')}`, alt: 'x' } }] },
    createdAt: 1, createdBy: data.owner.id, updatedAt: 1, updatedBy: data.owner.id, rev: 1,
  };
  delete data.templates; delete data.blobSalt;
  writeAtomic(path.join(dir, 'workspace.sbx'), encryptJson(data, KEY, 'workspace'));
  const st = new WorkspaceStorage({ dir, key: KEY });
  let blobs;
  const { data: loaded, legacy } = await st.load(() => { throw new Error('nicht neu'); }, (d) => {
    repairWorkspace(d);
    blobs = new BlobStore({ dir: path.join(dir, 'blobs'), key: KEY, salt: d.blobSalt });
    for (const n of Object.values(d.notes)) {
      for (const node of n.doc.content) {
        if (node.type === 'image' && node.attrs.src) {
          const m = node.attrs.src.match(/^data:([^;]+);base64,(.*)$/);
          node.attrs = { blob: blobs.put(Buffer.from(m[2], 'base64'), m[1]), alt: node.attrs.alt };
        }
      }
    }
  });
  assert.strictEqual(legacy, true);
  assert.ok(fs.existsSync(path.join(dir, 'workspace-1.0.sbx')));
  assert.ok(!fs.existsSync(path.join(dir, 'workspace.sbx')));
  const img = loaded.notes.n_alt.doc.content[1];
  assert.ok(img.attrs.blob && !img.attrs.src);
  assert.ok(blobs.get(img.attrs.blob).data.equals(png));
  assert.ok((await open(dir)).ws.data.notes.n_alt, 'beim nächsten Start aus den neuen Dateien');
});

test('Beschädigte Projektdatei wird aus der Sicherung wiederhergestellt', async () => {
  const dir = tmp();
  const { st, ws } = await open(dir);
  const p = Object.values(ws.data.projects).find((x) => !x.inbox);
  st.backupDaily(true);
  const file = path.join(dir, 'p', `${p.id}.sbx`);
  const buf = fs.readFileSync(file);
  buf[buf.length - 3] ^= 0xff;
  fs.writeFileSync(file, buf);
  const st2 = new WorkspaceStorage({ dir, key: KEY });
  const { data } = await st2.load(() => { throw new Error('x'); });
  assert.strictEqual(data.projects[p.id].title, p.title);
  assert.match(st2.warnings.join(' '), /wiederhergestellt/);
  assert.ok(fs.readdirSync(path.join(dir, 'beschaedigt')).length === 1);
});

test('Falscher Schlüssel wird erkannt (Wiederherstellungs-Modus)', async () => {
  const dir = tmp();
  (await open(dir)).st.flush();
  const st = new WorkspaceStorage({ dir, key: crypto.randomBytes(32) });
  await assert.rejects(() => st.load(() => ({})), (e) => e.code === 'KEY');
});

test('Wiederherstellungsschlüssel öffnet Sicherung und Datenordner', async () => {
  const { code, bytes } = keys.newRecoveryCode();
  assert.match(code, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  assert.ok(keys.normalizeCode(code.toLowerCase().replace(/-/g, ' ')).equals(bytes), 'tolerant bei Eingabe');
  assert.ok(keys.normalizeCode(code.replace(/-/g, '\u2013')).equals(bytes), 'typografische Striche (aus Word/PDF)');
  const wrap = await keys.wrapKey(KEY, bytes);
  assert.ok((await keys.unwrapKey(wrap, code)).equals(KEY));
  await assert.rejects(() => keys.unwrapKey(wrap, keys.newRecoveryCode().code), /passt nicht/);
  assert.throws(() => keys.normalizeCode('1234'), /32 Zeichen/);
  await assert.rejects(() => keys.unwrapKey(wrap, '1234'), /32 Zeichen/);
  // Kontrollabfrage einzelner Gruppen: tolerant bei Klein-/Leerzeichen, O→0, I/L→1
  const g2 = keys.codeGroup(code, 2);
  assert.ok(keys.groupMatches(code, 2, ` ${g2.toLowerCase()} `));
  assert.ok(!keys.groupMatches(code, 2, keys.codeGroup(code, 3) === g2 ? 'ZZZZ' : keys.codeGroup(code, 3)));

  const dir = tmp();
  const st = new WorkspaceStorage({ dir, key: KEY, recoveryWrap: () => wrap });
  await st.load(() => createWorkspaceData('Patrick'));
  const file = st.backupDaily(true);
  assert.ok(file, 'Sicherung geschrieben (mit Gegenprobe)');
  // Neuer PC: nur Datei + Code
  const { data, key } = await readBundle(file, { unlock: (h) => keys.unwrapKey(h.recovery, code) });
  assert.ok(key.equals(KEY));
  assert.ok(Object.keys(data.projects).length >= 2);
  assert.ok(Object.keys(readFolder(dir, await keys.unwrapKey(wrap, code)).projects).length >= 2);
  await assert.rejects(() => readBundle(file, { unlock: (h) => keys.unwrapKey(h.recovery, keys.newRecoveryCode().code) }), /passt nicht/);
});

test('Datei-Ablage: verschlüsselt, dedupliziert, manipulationssicher', () => {
  const dir = tmp();
  const salt = crypto.randomBytes(32).toString('base64');
  const bs = new BlobStore({ dir, key: KEY, salt });
  const data = crypto.randomBytes(5000);
  const id = bs.put(data, 'application/pdf');
  assert.strictEqual(bs.put(data, 'application/pdf'), id, 'gleicher Inhalt → gleiche ID');
  const got = bs.get(id);
  assert.ok(got.data.equals(data));
  assert.strictEqual(got.mime, 'application/pdf');
  const raw = fs.readFileSync(bs.file(id));
  assert.ok(!raw.includes(data.subarray(0, 64)), 'nicht im Klartext');
  raw[raw.length - 1] ^= 1;
  fs.writeFileSync(bs.file(id), raw);
  assert.throws(() => bs.get(id), /beschädigt/);
  assert.throws(() => bs.file('../../x'), /ungültig/);
  const other = new BlobStore({ dir, key: KEY, salt: crypto.randomBytes(32).toString('base64') });
  assert.notStrictEqual(other.idFor(data), id, 'ID hängt vom Arbeitsbereich ab');
});

test('Echtzeit-Notizen: Weitergabe, Rechte, Speicherung', () => {
  const data = createWorkspaceData('Patrick');
  const ws = new Workspace(repairWorkspace(data));
  const nb = Object.values(ws.data.notebooks)[0];
  const note = Object.values(ws.data.notes)[0];
  const dev = ws.addDevice({ name: 'Laptop', userName: 'Max', role: 'editor' });
  ws.apply({ type: 'notebook.setAccess', notebookId: nb.id, access: { mode: 'all' } }, ws.ownerActor());
  const docs = new NoteDocs({ workspace: ws, persistDelay: 5 });
  const got = { a: [], b: [] };
  const stateA = docs.subscribe(note.id, 'a', { update: (u) => got.a.push(u) });
  docs.subscribe(note.id, 'b', { update: (u) => got.b.push(u) });
  // Gerät A tippt
  const a = new Y.Doc();
  Y.applyUpdate(a, stateA);
  const sv = Y.encodeStateVector(a);
  a.getXmlFragment(FIELD).get(0).insert(1, [new Y.XmlElement('paragraph')]);
  const p = a.getXmlFragment(FIELD).get(0);
  assert.ok(p);
  const upd = Y.encodeStateAsUpdate(a, sv);
  const max = ws.deviceActor(dev.deviceId);
  assert.deepStrictEqual(docs.apply(note.id, upd, max, 'a'), { ok: true });
  assert.strictEqual(got.b.length, 1, 'an B weitergereicht');
  assert.strictEqual(got.a.length, 0, 'nicht zurück an A');
  // Leser darf nicht schreiben
  ws.updateDevice(dev.deviceId, { role: 'viewer' });
  assert.strictEqual(docs.apply(note.id, upd, ws.deviceActor(dev.deviceId), 'a').ok, false);
  // Unerlaubter Inhalt
  const evil = new Y.Doc();
  Y.applyUpdate(evil, docs.state(note.id));
  const sv2 = Y.encodeStateVector(evil);
  evil.getXmlFragment(FIELD).insert(0, [new Y.XmlElement('iframe')]);
  assert.strictEqual(docs.apply(note.id, Y.encodeStateAsUpdate(evil, sv2), ws.ownerActor(), 'a').ok, false);
  // Speichern: Text und Yjs-Zustand landen in der Notiz
  const text = new Y.Doc();
  Y.applyUpdate(text, docs.state(note.id));
  const sv3 = Y.encodeStateVector(text);
  const t = new Y.XmlText();
  const para = new Y.XmlElement('paragraph');
  para.insert(0, [t]);
  text.getXmlFragment(FIELD).insert(0, [para]);
  t.insert(0, 'Sitzung mit Bauleitung');
  assert.ok(docs.apply(note.id, Y.encodeStateAsUpdate(text, sv3), ws.ownerActor(), 'local').ok);
  const rev = ws.data.notes[note.id].rev;
  docs.persist(note.id);
  assert.match(ws.data.notes[note.id].text, /Sitzung mit Bauleitung/);
  assert.ok(ws.data.notes[note.id].rev > rev);
  assert.ok(ws.data.notes[note.id].y);
  // Zugriff entzogen → Abo wird beendet
  let reset = null;
  docs.subscribe(note.id, 'c', { update: () => {}, reset: (r) => { reset = r; } });
  ws.apply({ type: 'notebook.setAccess', notebookId: nb.id, access: { mode: 'private' } }, ws.ownerActor());
  docs.revalidate('c', ws.deviceActor(dev.deviceId));
  assert.strictEqual(reset, 'access');
  docs.close();
  // Neu laden aus gespeichertem Zustand
  const docs2 = new NoteDocs({ workspace: ws });
  const d = new Y.Doc();
  Y.applyUpdate(d, docs2.state(note.id));
  assert.match(JSON.stringify(d.getXmlFragment(FIELD).toJSON()), /Sitzung mit Bauleitung/);
  docs2.close();
  assert.ok(docToYDoc);
});
