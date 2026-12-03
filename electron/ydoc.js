'use strict';
/**
 * Notizen als Yjs-Dokumente (Echtzeit-Mitbearbeitung).
 *
 * Der Editor (TipTap/y-tiptap) speichert eine Notiz als Y.XmlFragment «default».
 * Hier liegen die Umwandlung JSON ⇄ Yjs (gleiches Format wie y-tiptap) und die
 * Prüfung eingehender Änderungen: Nur bekannte Knoten, Formatierungen und
 * Attribute werden angenommen, alles andere wird abgelehnt, BEVOR es ins
 * Dokument gelangt.
 */
const Y = require('yjs');

const FIELD = 'default';
const MAX_UPDATE_BYTES = 2 * 1024 * 1024;
const MAX_DOC_BYTES = 8 * 1024 * 1024;

const NODE_TYPES = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem',
  'blockquote', 'codeBlock', 'horizontalRule', 'hardBreak', 'image']);
const MARK_TYPES = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'highlight', 'link']);
// Attribute, die der Editor an Knoten setzt (Werte werden zusätzlich geprüft).
const ELEMENT_ATTRS = new Set(['level', 'start', 'type', 'checked', 'language', 'blob', 'alt', 'title', 'width', 'height', 'src']);
const LINK_ATTRS = new Set(['href', 'target', 'rel', 'class', 'title']);
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const BLOB_ID = /^[A-Za-z0-9_-]{20,64}$/;

// ---------------------------------------------------------- JSON → Yjs --
function marksToAttributes(marks) {
  const out = {};
  for (const m of marks || []) {
    if (!m || !MARK_TYPES.has(m.type)) continue;
    out[m.type] = m.type === 'link' ? { href: m.attrs && m.attrs.href } : {};
  }
  return out;
}

function elementAttrs(node) {
  const a = node.attrs || {};
  const out = {};
  if (node.type === 'heading') out.level = a.level || 2;
  if (node.type === 'orderedList') out.start = a.start || 1;
  if (node.type === 'taskItem') out.checked = a.checked === true;
  if (node.type === 'codeBlock' && a.language) out.language = a.language;
  if (node.type === 'image') {
    if (a.blob) out.blob = a.blob;
    if (a.alt) out.alt = a.alt;
  }
  return out;
}

function toYType(node) {
  const el = new Y.XmlElement(node.type);
  for (const [k, v] of Object.entries(elementAttrs(node))) el.setAttribute(k, v);
  const children = [];
  const content = node.content || [];
  for (let i = 0; i < content.length; i++) {
    if (content[i].type === 'text') {
      const run = [];
      while (i < content.length && content[i].type === 'text') run.push(content[i++]);
      i--;
      const t = new Y.XmlText();
      t.applyDelta(run.map((n) => ({ insert: n.text, attributes: marksToAttributes(n.marks) })));
      children.push(t);
    } else if (NODE_TYPES.has(content[i].type)) {
      children.push(toYType(content[i]));
    }
  }
  if (children.length) el.insert(0, children);
  return el;
}

/** Füllt ein leeres Y.Doc mit einem (bereinigten) TipTap-JSON-Dokument. */
function docToYDoc(json, ydoc = new Y.Doc()) {
  const frag = ydoc.getXmlFragment(FIELD);
  const blocks = (json && Array.isArray(json.content) ? json.content : []).filter((n) => NODE_TYPES.has(n.type));
  if (!blocks.length) blocks.push({ type: 'paragraph' });
  ydoc.transact(() => frag.insert(0, blocks.map(toYType)));
  return ydoc;
}

// ---------------------------------------------------------- Yjs → JSON --
function yToJson(item) {
  if (item instanceof Y.XmlText) {
    return item.toDelta().map((d) => {
      const text = { type: 'text', text: typeof d.insert === 'string' ? d.insert : '' };
      if (d.attributes) {
        const marks = Object.keys(d.attributes).map((k) => {
          const name = k.split('--')[0];
          const attrs = d.attributes[k];
          return attrs && typeof attrs === 'object' && Object.keys(attrs).length ? { type: name, attrs } : { type: name };
        });
        if (marks.length) text.marks = marks;
      }
      return text;
    }).filter((t) => t.text);
  }
  if (item instanceof Y.XmlElement) {
    const out = { type: item.nodeName };
    const attrs = item.getAttributes();
    if (Object.keys(attrs).length) out.attrs = attrs;
    const children = item.toArray().flatMap((c) => yToJson(c));
    if (children.length) out.content = children;
    return [out];
  }
  return [];
}

/** Liest das Dokument als TipTap-JSON (ungeprüft – danach sanitizeDoc verwenden). */
function yDocToJson(ydoc) {
  return { type: 'doc', content: ydoc.getXmlFragment(FIELD).toArray().flatMap((c) => yToJson(c)) };
}

/** Alle Bild-IDs (Blobs) eines Dokuments. */
function blobRefs(json, acc = new Set()) {
  if (!json || typeof json !== 'object') return acc;
  if (json.type === 'image' && json.attrs && typeof json.attrs.blob === 'string') acc.add(json.attrs.blob);
  if (Array.isArray(json.content)) for (const c of json.content) blobRefs(c, acc);
  return acc;
}

// --------------------------------------------------- Prüfung von Updates --
function checkAttrValue(name, v) {
  if (v === null) return true;
  switch (name) {
    case 'level': return [1, 2, 3].includes(v);
    case 'start': return Number.isInteger(v) && v > 0 && v < 100000;
    case 'checked': return typeof v === 'boolean';
    case 'blob': return typeof v === 'string' && BLOB_ID.test(v);
    case 'src': return false; // Bilder nur über «blob», nie über Adressen
    case 'width': case 'height': return (typeof v === 'number' && v > 0 && v < 100000) || (typeof v === 'string' && /^\d{1,5}(px|%)?$/.test(v));
    default: return (typeof v === 'string' && v.length <= 300) || typeof v === 'number' || typeof v === 'boolean';
  }
}

function checkFormat(key, value) {
  const name = String(key).split('--')[0];
  if (!MARK_TYPES.has(name)) return false;
  if (value === null) return true; // Formatierung endet
  if (typeof value !== 'object' || Array.isArray(value)) return value === true;
  for (const [k, v] of Object.entries(value)) {
    if (name !== 'link') { if (v !== null && typeof v !== 'string') return false; continue; }
    if (!LINK_ATTRS.has(k)) return false;
    if (k === 'href') { if (typeof v !== 'string' || v.length > 2000 || !SAFE_LINK.test(v.trim())) return false; }
    else if (v !== null && (typeof v !== 'string' || v.length > 200)) return false;
  }
  if (name === 'link' && typeof value.href !== 'string') return false;
  return true;
}

/**
 * Prüft ein Yjs-Update, ohne es anzuwenden.
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
function inspectUpdate(update) {
  if (!(update instanceof Uint8Array) || update.length === 0) return { ok: false, reason: 'leer' };
  if (update.length > MAX_UPDATE_BYTES) return { ok: false, reason: 'zu gross' };
  let decoded;
  try { decoded = Y.decodeUpdate(update); } catch { return { ok: false, reason: 'unlesbar' }; }
  for (const s of decoded.structs) {
    if (!(s instanceof Y.Item)) continue; // GC / Skip
    if (typeof s.parent === 'string' && s.parent !== FIELD) return { ok: false, reason: 'fremder Bereich' };
    const c = s.content;
    if (c instanceof Y.ContentDeleted) continue;
    if (c instanceof Y.ContentString) {
      if (s.parentSub != null) return { ok: false, reason: 'Text als Attribut' };
      continue;
    }
    if (c instanceof Y.ContentType) {
      if (s.parentSub != null) return { ok: false, reason: 'Typ als Attribut' };
      if (c.type instanceof Y.XmlElement) {
        if (!NODE_TYPES.has(c.type.nodeName)) return { ok: false, reason: `Knoten «${String(c.type.nodeName).slice(0, 30)}»` };
        continue;
      }
      if (c.type instanceof Y.XmlText) continue;
      return { ok: false, reason: 'Typ nicht erlaubt' };
    }
    if (c instanceof Y.ContentFormat) {
      if (!checkFormat(c.key, c.value)) return { ok: false, reason: 'Formatierung nicht erlaubt' };
      continue;
    }
    if (c instanceof Y.ContentAny) {
      if (s.parentSub == null || !ELEMENT_ATTRS.has(s.parentSub)) return { ok: false, reason: 'Attribut nicht erlaubt' };
      for (const v of c.arr) if (!checkAttrValue(s.parentSub, v)) return { ok: false, reason: `Wert für «${s.parentSub}»` };
      continue;
    }
    return { ok: false, reason: 'Inhalt nicht erlaubt' }; // Binary, JSON, Embed, Unterdokumente
  }
  return { ok: true };
}

const toB64 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
const fromB64 = (s) => new Uint8Array(Buffer.from(String(s), 'base64'));

module.exports = {
  Y, FIELD, MAX_UPDATE_BYTES, MAX_DOC_BYTES, docToYDoc, yDocToJson, blobRefs, inspectUpdate, toB64, fromB64,
};
