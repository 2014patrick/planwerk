'use strict';
/**
 * Offline-Zwischenspeicher für einen verbundenen Host.
 *
 * Damit lässt sich ein geteilter Arbeitsbereich auch lesen, wenn der Host aus
 * ist. Alles liegt verschlüsselt mit dem Schlüssel DIESES Geräts:
 *   cache/<Verbindung>/view.sbx        letzter bekannter Stand
 *   cache/<Verbindung>/n/<Notiz>.sbx   Notizinhalt (Yjs)
 *   cache/<Verbindung>/blobs/…         geöffnete Bilder und Anhänge
 * Wird die Verbindung entfernt oder der Zugriff entzogen, wird alles gelöscht.
 */
const fs = require('fs');
const path = require('path');
const { encryptJson, decryptJson, writeAtomic } = require('./secure-file');
const { BlobStore } = require('./blobs');
const { Y, toB64, fromB64 } = require('./ydoc');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

class RemoteCache {
  constructor({ dir, key, connId }) {
    this.dir = dir;
    this.key = key;
    this.connId = connId;
    this.blobs = new BlobStore({ dir: path.join(dir, 'blobs'), key });
    this.viewTimer = null;
    this.pendingView = null;
    this.noteTimers = new Map();
    this.pendingNotes = new Map();
  }

  aad(part) { return `cache:${this.connId}:${part}`; }

  loadView() {
    try {
      const v = decryptJson(fs.readFileSync(path.join(this.dir, 'view.sbx')), this.key, this.aad('view'));
      return v && v.view ? v : null;
    } catch { return null; }
  }

  saveView(view, delay = 1500) {
    this.pendingView = view;
    if (this.viewTimer) return;
    this.viewTimer = setTimeout(() => this.flushView(), delay);
  }

  flushView() {
    if (this.viewTimer) { clearTimeout(this.viewTimer); this.viewTimer = null; }
    if (!this.pendingView) return;
    const view = this.pendingView;
    this.pendingView = null;
    try { writeAtomic(path.join(this.dir, 'view.sbx'), encryptJson({ savedAt: Date.now(), view }, this.key, this.aad('view'))); } catch { /* best effort */ }
  }

  noteFile(noteId) {
    if (!ID_RE.test(noteId)) throw new Error('ID ungültig');
    return path.join(this.dir, 'n', `${noteId}.sbx`);
  }

  loadNote(noteId) {
    if (this.pendingNotes.has(noteId)) return this.pendingNotes.get(noteId);
    try { return decryptJson(fs.readFileSync(this.noteFile(noteId)), this.key, this.aad(`n:${noteId}`)); } catch { return null; }
  }

  /** Ganzer Zustand (z. B. nach dem Abo). */
  saveNote(noteId, rev, state) {
    this.pendingNotes.set(noteId, { rev, y: toB64(state) });
    this.scheduleNote(noteId);
  }

  /** Einzelne Änderung einrechnen. */
  mergeNote(noteId, update) {
    const cur = this.loadNote(noteId);
    if (!cur) return;
    try {
      const merged = Y.mergeUpdates([fromB64(cur.y), update]);
      this.pendingNotes.set(noteId, { rev: cur.rev, y: toB64(merged) });
      this.scheduleNote(noteId);
    } catch { /* ungültig – beim nächsten Abo neu */ }
  }

  setNoteRev(noteId, rev) {
    const cur = this.loadNote(noteId);
    if (cur && cur.rev !== rev) { this.pendingNotes.set(noteId, { ...cur, rev }); this.scheduleNote(noteId); }
  }

  scheduleNote(noteId) {
    if (this.noteTimers.has(noteId)) return;
    this.noteTimers.set(noteId, setTimeout(() => this.flushNote(noteId), 1500));
  }

  flushNote(noteId) {
    clearTimeout(this.noteTimers.get(noteId));
    this.noteTimers.delete(noteId);
    const v = this.pendingNotes.get(noteId);
    if (!v) return;
    this.pendingNotes.delete(noteId);
    try { writeAtomic(this.noteFile(noteId), encryptJson(v, this.key, this.aad(`n:${noteId}`))); } catch { /* best effort */ }
  }

  dropNote(noteId) {
    clearTimeout(this.noteTimers.get(noteId));
    this.noteTimers.delete(noteId);
    this.pendingNotes.delete(noteId);
    try { fs.rmSync(this.noteFile(noteId), { force: true }); } catch { /* egal */ }
  }

  /** Notizen entfernen, die nicht mehr freigegeben sind. */
  prune(view) {
    let files = [];
    try { files = fs.readdirSync(path.join(this.dir, 'n')); } catch { return; }
    for (const f of files) {
      const id = f.slice(0, -4);
      if (f.endsWith('.sbx') && !(view.notes || {})[id]) this.dropNote(id);
    }
  }

  flush() {
    this.flushView();
    for (const id of [...this.pendingNotes.keys()]) this.flushNote(id);
  }

  wipe() {
    clearTimeout(this.viewTimer);
    for (const t of this.noteTimers.values()) clearTimeout(t);
    this.noteTimers.clear();
    this.pendingNotes.clear();
    this.pendingView = null;
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch { /* egal */ }
  }
}

module.exports = { RemoteCache };
