// Prüft, dass Planwerks Umwandlung JSON ⇄ Yjs exakt dem Format des Editors
// (y-tiptap mit dem echten Editor-Schema) entspricht, und dass die Prüfung
// eingehender Änderungen Unerlaubtes ablehnt.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { getSchema } from '@tiptap/core';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import * as YE from 'yjs';
import { editorExtensions } from '../src/editor/extensions.js';

const require = createRequire(import.meta.url);
const { Y, docToYDoc, yDocToJson, inspectUpdate, FIELD } = require('../electron/ydoc.js');
const { sanitizeDoc } = require('../electron/model.js');

const schema = getSchema(editorExtensions());
const BLOB = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

const SAMPLE = sanitizeDoc({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titel' }] },
    { type: 'paragraph', content: [
      { type: 'text', text: 'Hallo ' },
      { type: 'text', text: 'fett', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' und ' },
      { type: 'text', text: 'Link', marks: [{ type: 'link', attrs: { href: 'https://sphere-interactive.com' } }, { type: 'italic' }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'Zeile 2', marks: [{ type: 'highlight' }] },
    ] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Punkt' }] }] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Drei' }] }] }] },
    { type: 'taskList', content: [
      { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Erledigt' }] }] },
      { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Offen' }] }] },
    ] },
    { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'let x = 1;' }] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Zitat', marks: [{ type: 'strike' }, { type: 'underline' }, { type: 'code' }] }] }] },
    { type: 'horizontalRule' },
    { type: 'image', attrs: { blob: BLOB, alt: 'Foto' } },
    { type: 'paragraph' },
  ],
});

// Reihenfolge von Formatierungen ist bedeutungslos (der Editor sortiert sie nach Schema).
const norm = (n) => {
  if (Array.isArray(n)) return n.map(norm);
  if (!n || typeof n !== 'object') return n;
  const o = { ...n };
  if (o.marks) o.marks = [...o.marks].sort((a, b) => a.type.localeCompare(b.type));
  if (o.content) o.content = norm(o.content);
  return o;
};

const viaEditor = (json) => {
  const d = new YE.Doc();
  prosemirrorJSONToYXmlFragment(schema, json, d.getXmlFragment(FIELD));
  return YE.encodeStateAsUpdate(d);
};
const readCjs = (update) => { const d = new Y.Doc(); Y.applyUpdate(d, update); return d; };

test('JSON → Yjs: gleiches Ergebnis wie der Editor', () => {
  const mine = yDocToJson(docToYDoc(SAMPLE));
  const editor = yDocToJson(readCjs(viaEditor(SAMPLE)));
  assert.deepStrictEqual(norm(sanitizeDoc(mine)), norm(sanitizeDoc(editor)));
  assert.deepStrictEqual(norm(sanitizeDoc(mine)), norm(SAMPLE));
});

test('Der Editor liest Planwerks Yjs-Dokument ohne Verluste', () => {
  const update = Y.encodeStateAsUpdate(docToYDoc(SAMPLE));
  const d = new YE.Doc();
  YE.applyUpdate(d, update);
  let deleted = false;
  d.on('update', () => { deleted = true; }); // y-tiptap löscht ungültige Knoten – das darf nicht passieren
  const node = yXmlFragmentToProseMirrorRootNode(d.getXmlFragment(FIELD), schema);
  assert.strictEqual(deleted, false);
  assert.deepStrictEqual(norm(sanitizeDoc(node.toJSON())), norm(SAMPLE));
});

test('Prüfung: Änderungen aus dem Editor werden angenommen', () => {
  assert.deepStrictEqual(inspectUpdate(viaEditor(SAMPLE)), { ok: true });
  // Tippen in ein bestehendes Dokument
  const d = docToYDoc(SAMPLE);
  const before = Y.encodeStateVector(d);
  const text = d.getXmlFragment(FIELD).get(1).get(0);
  text.insert(0, 'Neu: ');
  text.format(0, 4, { bold: {} });
  assert.deepStrictEqual(inspectUpdate(Y.encodeStateAsUpdate(d, before)), { ok: true });
});

test('Prüfung: Unerlaubtes wird abgelehnt', () => {
  const bad = (fn) => {
    const d = docToYDoc(SAMPLE);
    const sv = Y.encodeStateVector(d);
    fn(d, d.getXmlFragment(FIELD));
    return inspectUpdate(Y.encodeStateAsUpdate(d, sv));
  };
  assert.strictEqual(bad((d, f) => f.insert(0, [new Y.XmlElement('script')])).ok, false, 'unbekannter Knoten');
  assert.strictEqual(bad((d, f) => { const p = new Y.XmlElement('paragraph'); const t = new Y.XmlText(); p.insert(0, [t]); f.insert(0, [p]); t.insert(0, 'x', { link: { href: 'javascript:alert(1)' } }); }).ok, false, 'javascript-Link');
  assert.strictEqual(bad((d, f) => { const p = new Y.XmlElement('paragraph'); const t = new Y.XmlText(); p.insert(0, [t]); f.insert(0, [p]); t.insert(0, 'x', { onclick: {} }); }).ok, false, 'unbekannte Formatierung');
  assert.strictEqual(bad((d, f) => { const i = new Y.XmlElement('image'); f.insert(0, [i]); i.setAttribute('src', 'https://evil.example/x.png'); }).ok, false, 'Bild über Adresse');
  assert.strictEqual(bad((d, f) => { const i = new Y.XmlElement('image'); f.insert(0, [i]); i.setAttribute('blob', '../../etc'); }).ok, false, 'falsche Blob-ID');
  assert.strictEqual(bad((d, f) => { f.get(0).setAttribute('onload', 'x'); }).ok, false, 'unbekanntes Attribut');
  assert.strictEqual(bad((d) => { d.getMap('andere').set('x', 1); }).ok, false, 'fremder Bereich');
  assert.strictEqual(bad((d) => { d.getXmlFragment(FIELD).insert(0, [new Y.XmlElement('paragraph')]); }).ok, true, 'normaler Absatz');
  assert.strictEqual(bad((d, f) => { const p = new Y.XmlElement('paragraph'); f.insert(0, [p]); p.insert(0, [new Y.XmlElement('heading')]); }).ok, true, 'Struktur wird im Editor geprüft');
  assert.strictEqual(inspectUpdate(new Uint8Array([1, 2, 3])).ok, false, 'Unsinn');
  assert.strictEqual(inspectUpdate(new Uint8Array(3 * 1024 * 1024)).ok, false, 'zu gross');
  const sub = docToYDoc(SAMPLE);
  const sv = Y.encodeStateVector(sub);
  sub.getXmlFragment(FIELD).insert(0, [new Y.XmlText()]);
  sub.getXmlFragment(FIELD).get(0).insertEmbed(0, { x: 1 });
  assert.strictEqual(inspectUpdate(Y.encodeStateAsUpdate(sub, sv)).ok, false, 'Einbettung');
});
