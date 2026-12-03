'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Workspace, createWorkspaceData, repairWorkspace } = require('../electron/model');

const BLOB = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
function ws(blobs = new Set([BLOB])) {
  return new Workspace(repairWorkspace(createWorkspaceData('Patrick')), { hasBlob: (id) => blobs.has(id) });
}

test('Papierkorb: löschen, wiederherstellen an alter Stelle, endgültig löschen', () => {
  const w = ws();
  const o = w.ownerActor();
  const p = Object.values(w.data.projects).find((x) => !x.inbox);
  const s = p.sections[0];
  const ids = [...s.taskIds];
  const victim = ids[1];
  w.apply({ type: 'task.delete', projectId: p.id, taskId: victim }, o);
  assert.ok(!p.tasks[victim] && !s.taskIds.includes(victim));
  assert.strictEqual(p.trash[0].task.id, victim);
  w.apply({ type: 'task.restore', projectId: p.id, taskId: victim }, o);
  assert.deepStrictEqual(s.taskIds, ids, 'wieder an derselben Position');
  assert.strictEqual(p.trash.length, 0);
  w.apply({ type: 'task.delete', projectId: p.id, taskId: victim }, o);
  w.apply({ type: 'task.purge', projectId: p.id, taskId: victim }, o);
  assert.throws(() => w.apply({ type: 'task.restore', projectId: p.id, taskId: victim }, o), /nicht im Papierkorb/);
  // Liste löschen → Karten im Papierkorb, Wiederherstellen in die erste Liste
  const sec2 = p.sections[1];
  const moved = [...sec2.taskIds];
  w.apply({ type: 'section.delete', projectId: p.id, sectionId: sec2.id }, o);
  assert.strictEqual(p.trash.length, moved.length);
  w.apply({ type: 'task.restore', projectId: p.id, taskId: moved[0] }, o);
  assert.ok(p.sections[0].taskIds.includes(moved[0]));
  // Nach 30 Tagen automatisch weg
  p.trash.forEach((x) => { x.deletedAt = Date.now() - 31 * 86400000; });
  repairWorkspace(w.data);
  assert.strictEqual(p.trash.length, 0);
});

test('Anhänge: nur gespeicherte Dateien, sichere Namen, Titelbild', () => {
  const w = ws();
  const o = w.ownerActor();
  const p = Object.values(w.data.projects).find((x) => !x.inbox);
  const tid = p.sections[0].taskIds[0];
  assert.throws(() => w.apply({ type: 'attachment.add', projectId: p.id, taskId: tid, blob: 'X'.repeat(32), name: 'a.pdf', size: 1, mime: 'application/pdf' }, o), /nicht gefunden/);
  const r = w.apply({ type: 'attachment.add', projectId: p.id, taskId: tid, blob: BLOB, name: 'Rechnung\u202Efdp.exe', size: 10, mime: 'image/jpeg' }, o).result;
  const t = p.tasks[tid];
  assert.strictEqual(t.attachments[0].name, 'Rechnungfdp.exe', 'Richtungszeichen entfernt');
  assert.strictEqual(t.coverImage, r.id, 'erstes Bild wird Titelbild');
  w.apply({ type: 'attachment.add', projectId: p.id, taskId: tid, blob: BLOB, name: '../plan.pdf', size: 10, mime: 'application/pdf' }, o);
  assert.strictEqual(t.attachments[1].name, '__plan.pdf', 'kein Pfad');
  assert.throws(() => w.apply({ type: 'task.update', projectId: p.id, taskId: tid, patch: { coverImage: t.attachments[1].id } }, o), /Nur Bilder/);
  w.apply({ type: 'attachment.remove', projectId: p.id, taskId: tid, attachmentId: r.id }, o);
  assert.strictEqual(t.coverImage, null);
  assert.ok(w.attachmentRefs().has(BLOB), 'Verweis bleibt durch den zweiten Anhang');
  // Gelöschte Aufgabe hält ihre Dateien (für Wiederherstellen)
  w.apply({ type: 'task.delete', projectId: p.id, taskId: tid }, o);
  assert.ok(w.attachmentRefs().has(BLOB));
});

test('Vorlagen: eingebaut (Elektro), eigene speichern und verwenden', () => {
  const w = ws();
  const o = w.ownerActor();
  const id = w.apply({ type: 'project.create', title: 'EFH', template: 'elektro-installation' }, o).result.id;
  const p = w.data.projects[id];
  assert.deepStrictEqual(p.sections.map((s) => s.title), ['Vorbereitung', 'Rohinstallation', 'Fertigmontage', 'Prüfung & Abnahme', 'Abschluss']);
  const mess = Object.values(p.tasks).find((t) => t.title === 'Mess- und Prüfprotokoll erstellen');
  assert.ok(mess.checklist.length >= 8 && mess.priority === 1);
  assert.throws(() => w.apply({ type: 'project.create', title: 'x', template: '__proto__' }, o), /ungültig/);
  const tpl = w.apply({ type: 'template.save', projectId: id, title: 'Mein Ablauf' }, o).result.id;
  assert.strictEqual(w.viewFor(o).templates[0].title, 'Mein Ablauf');
  const copy = w.data.projects[w.apply({ type: 'project.create', title: 'Neu', templateId: tpl }, o).result.id];
  assert.strictEqual(Object.keys(copy.tasks).length, Object.keys(p.tasks).length);
  assert.ok(Object.values(copy.tasks).every((t) => t.checklist.every((c) => !c.done)));
  const added = w.apply({ type: 'checklist.addMany', projectId: id, taskId: p.sections[0].taskIds[0], template: 'messprotokoll' }, o).result;
  assert.ok(added.count >= 8);
  w.apply({ type: 'template.delete', templateId: tpl }, o);
  assert.strictEqual(w.viewFor(o).templates.length, 0);
});

test('Notizen: Ansicht ohne Inhalt, Inhalt über Echtzeit-Speicherung', () => {
  const w = ws();
  const note = Object.values(w.data.notes)[0];
  assert.ok(note.doc);
  const v = w.viewFor(w.ownerActor()).notes[note.id];
  assert.ok(v.text && v.doc === undefined && v.y === undefined);
  assert.throws(() => w.apply({ type: 'note.update', noteId: note.id, patch: { doc: { type: 'doc' } } }, w.ownerActor()), /unbekanntes Feld/);
  const rev = note.rev;
  w.setNoteContent(note.id, { y: 'AA==', doc: { type: 'doc', content: [] }, text: 'Neu' }, w.ownerActor());
  assert.strictEqual(w.data.notes[note.id].text, 'Neu');
  assert.strictEqual(w.data.notes[note.id].rev, rev + 1);
});
