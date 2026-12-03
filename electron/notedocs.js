'use strict';
/**
 * Echtzeit-Notizen auf dem Host (lokaler Arbeitsbereich).
 *
 * Pro geöffneter Notiz gibt es ein Y.Doc. Änderungen kommen vom eigenen
 * Fenster (IPC) oder von verbundenen Geräten (WSS), werden geprüft, angewendet
 * und an alle anderen weitergereicht, die dieselbe Notiz offen haben. Der
 * Text für Suche/Vorschau wird verzögert abgeleitet und gespeichert.
 */
const { Y, docToYDoc, yDocToJson, inspectUpdate, toB64, fromB64, MAX_DOC_BYTES } = require('./ydoc');
const { sanitizeDoc, plainText, EMPTY_DOC } = require('./model');

const MAX_AWARENESS_BYTES = 64 * 1024;
const IDLE_MS = 5 * 60 * 1000;

class NoteDocs {
  /**
   * @param {object} o
   * @param {import('./model').Workspace} o.workspace
   * @param {number} [o.persistDelay]
   */
  constructor({ workspace, persistDelay = 1200 }) {
    this.workspace = workspace;
    this.persistDelay = persistDelay;
    this.entries = new Map();
    this.gcTimer = setInterval(() => this.gc(), 60 * 1000);
    if (this.gcTimer.unref) this.gcTimer.unref();
  }

  setWorkspace(ws) {
    for (const id of [...this.entries.keys()]) this.drop(id, 'reload');
    this.workspace = ws;
  }

  ensure(noteId) {
    let e = this.entries.get(noteId);
    if (e) { e.lastUsed = Date.now(); return e; }
    const note = this.workspace.data.notes[noteId];
    if (!note) return null;
    let doc = new Y.Doc();
    try {
      if (note.y) Y.applyUpdate(doc, fromB64(note.y));
      else docToYDoc(note.doc || EMPTY_DOC(), doc);
    } catch {
      // Beschädigter Yjs-Zustand: aus dem gespeicherten Text neu aufbauen
      doc = docToYDoc(note.doc || EMPTY_DOC(), new Y.Doc());
    }
    const size = Y.encodeStateAsUpdate(doc).length;
    e = { doc, subs: new Map(), dirty: !note.y, timer: null, actor: null, size, lastUsed: Date.now() };
    this.entries.set(noteId, e);
    if (e.dirty) this.schedule(noteId, e);
    return e;
  }

  /** Vollständiger Zustand (für Abo und Offline-Zwischenspeicher). */
  state(noteId) {
    const e = this.ensure(noteId);
    return e ? Y.encodeStateAsUpdate(e.doc) : null;
  }

  subscribe(noteId, subId, handlers) {
    const e = this.ensure(noteId);
    if (!e) return null;
    e.subs.set(subId, handlers);
    return Y.encodeStateAsUpdate(e.doc);
  }

  unsubscribe(noteId, subId) {
    const e = this.entries.get(noteId);
    if (!e || !e.subs.delete(subId)) return;
    // Cursor dieses Teilnehmers bei den anderen entfernen
    for (const [, h] of e.subs) if (h.left) h.left(subId);
  }

  unsubscribeAll(subId) {
    for (const [id] of this.entries) this.unsubscribe(id, subId);
  }

  subscriptions(subId) {
    const out = [];
    for (const [id, e] of this.entries) if (e.subs.has(subId)) out.push(id);
    return out;
  }

  /**
   * Wendet eine Änderung an.
   * @returns {{ok: boolean, reason?: string}}
   */
  apply(noteId, update, actor, fromSubId) {
    const note = this.workspace.data.notes[noteId];
    if (!note || !this.workspace.canSeeNote(note, actor)) return { ok: false, reason: 'Notiz nicht gefunden' };
    if (actor.role !== 'owner' && actor.role !== 'editor') return { ok: false, reason: 'Nur Leserechte' };
    if (note.trashed) return { ok: false, reason: 'Notiz liegt im Papierkorb' };
    const check = inspectUpdate(update);
    if (!check.ok) return { ok: false, reason: `Änderung abgelehnt (${check.reason})` };
    const e = this.ensure(noteId);
    if (e.size + update.length > MAX_DOC_BYTES) return { ok: false, reason: 'Notiz ist zu gross' };
    try {
      Y.applyUpdate(e.doc, update, fromSubId);
    } catch {
      return { ok: false, reason: 'Änderung unlesbar' };
    }
    e.size += update.length;
    for (const [sid, h] of e.subs) if (sid !== fromSubId) h.update(update);
    e.actor = actor;
    e.dirty = true;
    this.schedule(noteId, e);
    return { ok: true };
  }

  /** Cursor/Auswahl weiterreichen (wird nicht gespeichert). */
  awareness(noteId, update, fromSubId) {
    const e = this.entries.get(noteId);
    if (!e || !e.subs.has(fromSubId) || !(update instanceof Uint8Array) || update.length > MAX_AWARENESS_BYTES) return;
    for (const [sid, h] of e.subs) if (sid !== fromSubId && h.awareness) h.awareness(update);
  }

  schedule(noteId, e) {
    if (e.timer) return;
    e.timer = setTimeout(() => { e.timer = null; this.persist(noteId); }, this.persistDelay);
  }

  persist(noteId) {
    const e = this.entries.get(noteId);
    if (!e || !e.dirty) return;
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    e.dirty = false;
    const state = Y.encodeStateAsUpdate(e.doc);
    e.size = state.length;
    const doc = sanitizeDoc(yDocToJson(e.doc)) || EMPTY_DOC();
    this.workspace.setNoteContent(noteId, { y: toB64(state), doc, text: plainText(doc) }, e.actor);
  }

  flushAll() {
    for (const [id] of this.entries) this.persist(id);
  }

  /** Notiz gelöscht oder Zugriff entzogen: Teilnehmer informieren. */
  drop(noteId, reason = 'deleted') {
    const e = this.entries.get(noteId);
    if (!e) return;
    if (e.timer) clearTimeout(e.timer);
    if (reason !== 'deleted' && e.dirty) this.persist(noteId);
    for (const [, h] of e.subs) if (h.reset) h.reset(reason);
    e.doc.destroy();
    this.entries.delete(noteId);
  }

  /** Nach Freigabeänderungen: Abos entfernen, die nicht mehr erlaubt sind. */
  revalidate(subId, actor) {
    for (const [id, e] of this.entries) {
      const h = e.subs.get(subId);
      if (!h) continue;
      const note = this.workspace.data.notes[id];
      if (!note || !actor || !this.workspace.canSeeNote(note, actor)) {
        e.subs.delete(subId);
        if (h.reset) h.reset('access');
      }
    }
  }

  gc() {
    const t = Date.now();
    for (const [id, e] of this.entries) {
      if (!this.workspace.data.notes[id]) { this.drop(id, 'deleted'); continue; }
      if (!e.subs.size && !e.dirty && t - e.lastUsed > IDLE_MS) { e.doc.destroy(); this.entries.delete(id); }
    }
  }

  close() {
    clearInterval(this.gcTimer);
    this.flushAll();
  }
}

module.exports = { NoteDocs };
