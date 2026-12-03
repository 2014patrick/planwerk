'use strict';
/**
 * Verbindung zu einem fremden Host (Client-Modus).
 *
 * Die Verbindung vertraut ausschliesslich dem beim Koppeln gepinnten
 * Zertifikat (Fingerabdruck). Ein anderes Zertifikat – z. B. durch einen
 * Angreifer im Netz – führt zum sofortigen Abbruch, ohne dass Zugangsdaten
 * übertragen werden.
 *
 * Ist der Host nicht erreichbar, bleibt der letzte Stand aus dem
 * verschlüsselten Zwischenspeicher lesbar (nur lesen).
 */
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { PROTOCOL_VERSION, MAX_MESSAGE_BYTES, BLOB_CHUNK_BYTES } = require('./config');
const { fpEqual, parseConnectionString, probeCertificate } = require('./net-util');
const { Y, toB64, fromB64, yDocToJson, blobRefs } = require('./ydoc');

const MAX_FRAGMENTED = 256 * 1024 * 1024;
const MAX_QUEUED_NOTE_BYTES = 4 * 1024 * 1024;
const PREFETCH_BLOB_BUDGET = 300 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/;

function mergeDelta(view, d) {
  for (const k of ['projects', 'notebooks', 'notes']) {
    if (!d[k]) continue;
    for (const [key, v] of Object.entries(d[k])) {
      if (v === null) delete view[k][key];
      else view[k][key] = v;
    }
  }
  if (d.labels) view.labels = d.labels;
  if (d.templates) view.templates = d.templates;
  if (d.members) view.members = d.members;
  if (d.workspace) view.workspace = d.workspace;
  if (d.me) view.me = d.me;
  return view;
}

function openSocket({ host, port, certPem, fingerprint }) {
  const h = net.isIPv6(host) ? `[${host}]` : host;
  return new WebSocket(`wss://${h}:${port}/planwerk`, {
    ca: [certPem],
    // Hostname ist egal (IP kann wechseln) – entscheidend ist der Fingerabdruck.
    checkServerIdentity: (_host, cert) => (fpEqual(cert.fingerprint256, fingerprint)
      ? undefined
      : Object.assign(new Error('Fingerabdruck stimmt nicht'), { code: 'FINGERPRINT' })),
    minVersion: 'TLSv1.3',
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
    handshakeTimeout: 10000,
    followRedirects: false,
  });
}

/** Zertifikatsfehler sind nie vorübergehend – sie bedeuten einen anderen Host. */
function isCertError(e) {
  if (!e) return false;
  const code = String(e.code || '');
  return code === 'FINGERPRINT' || code.startsWith('ERR_TLS_CERT') || /CERT|SIGNATURE|SELF_SIGNED|ISSUER/.test(code)
    || /certificate|Fingerabdruck/i.test(String(e.message || ''));
}

function verifyOpenSocket(sock, fingerprint) {
  // Doppelte Absicherung: Fingerabdruck nach dem Handshake noch einmal prüfen.
  const s = sock._socket;
  const cert = s && typeof s.getPeerCertificate === 'function' ? s.getPeerCertificate() : null;
  return !!cert && fpEqual(cert.fingerprint256, fingerprint);
}

/** Koppelt dieses Gerät mit einem Host über einen Verbindungscode. */
async function pair({ connectionString, userName, deviceName, onPending }) {
  const info = parseConnectionString(connectionString);
  const certPem = await probeCertificate(info.host, info.port, info.fingerprint);
  return new Promise((resolve, reject) => {
    const sock = openSocket({ ...info, certPem });
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.close(1000); } catch { /* egal */ }
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('Zeitüberschreitung – der Host hat nicht rechtzeitig geantwortet.')), 140000);
    sock.on('open', () => {
      if (!verifyOpenSocket(sock, info.fingerprint)) return finish(new Error('Sicherheitswarnung: Fingerabdruck stimmt nicht.'));
      sock.send(JSON.stringify({ t: 'hello', proto: PROTOCOL_VERSION, mode: 'invite', invite: info.invite, userName, deviceName }));
    });
    sock.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { return; }
      if (msg.t === 'pending') onPending && onPending();
      else if (msg.t === 'welcome') {
        finish(null, {
          id: 'c_' + crypto.randomBytes(9).toString('base64url'),
          label: typeof msg.workspace === 'string' ? msg.workspace.slice(0, 80) : (info.name || info.host),
          hostName: typeof msg.hostName === 'string' ? msg.hostName.slice(0, 60) : '',
          host: info.host,
          port: info.port,
          fingerprint: info.fingerprint,
          certPem,
          deviceId: msg.deviceId,
          secret: msg.secret,
          userName,
          pairedAt: Date.now(),
        });
      } else if (msg.t === 'error') finish(new Error(msg.message || 'Verbindung abgelehnt'));
    });
    sock.on('error', (e) => finish(isCertError(e) ? new Error('Sicherheitswarnung: Fingerabdruck stimmt nicht.') : new Error('Verbindung fehlgeschlagen: ' + e.message)));
    sock.on('close', (code, reason) => finish(new Error(reason && reason.length ? `Verbindung beendet: ${reason}` : 'Verbindung beendet')));
  });
}

class RemoteWorkspace extends EventEmitter {
  /**
   * @param {object} profile
   * @param {object} [o]
   * @param {import('./remote-cache').RemoteCache} [o.cache]
   */
  constructor(profile, { cache = null } = {}) {
    super();
    this.profile = profile;
    this.cache = cache;
    this.sock = null;
    const cached = cache ? cache.loadView() : null;
    this.view = cached ? cached.view : null;
    this.cachedAt = cached ? cached.savedAt : null;
    this.live = false;
    this.status = 'offline'; // offline | connecting | online | error
    this.error = null;
    this.stopped = true;
    this.retry = 0;
    this.retryTimer = null;
    this.pending = new Map();
    this.seq = 1;
    this.frags = new Map();
    this.openNotes = new Map();
    this.blobWaits = new Map();
    this.prefetchRun = 0;
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    if (status !== 'online') this.live = false;
    this.emit('status', { status, error });
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    if (this.sock) { try { this.sock.close(1000); } catch { /* egal */ } }
    this.sock = null;
    this.failPending('Verbindung getrennt');
    if (this.cache) this.cache.flush();
    this.setStatus('offline');
  }

  reconnectNow() {
    clearTimeout(this.retryTimer);
    this.retry = 0;
    this.stopped = false;
    if (this.sock) { try { this.sock.terminate(); } catch { /* egal */ } this.sock = null; }
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    this.setStatus('connecting');
    const p = this.profile;
    let fatal = null;
    let revoked = false;
    const sock = openSocket(p);
    this.sock = sock;
    sock.on('open', () => {
      if (!verifyOpenSocket(sock, p.fingerprint)) {
        fatal = 'Sicherheitswarnung: Das Zertifikat des Hosts hat sich geändert. Verbindung blockiert.';
        return sock.terminate();
      }
      sock.send(JSON.stringify({ t: 'hello', proto: PROTOCOL_VERSION, mode: 'device', deviceId: p.deviceId, secret: p.secret }));
    });
    sock.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      if (msg.t === 'error') {
        if (['auth', 'version', 'denied'].includes(msg.code)) fatal = msg.message;
        if (msg.code === 'auth') revoked = true;
        return;
      }
      this.handle(msg);
    });
    sock.on('error', (e) => {
      if (isCertError(e)) fatal = 'Sicherheitswarnung: Das Zertifikat des Hosts hat sich geändert. Verbindung blockiert – möglicherweise gibt sich ein anderes Gerät als Host aus. Wenn der Host neu eingerichtet wurde, entferne die Verbindung und koppel neu.';
    });
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.frags.clear();
      this.failPending('Verbindung unterbrochen');
      if (this.stopped) return;
      if (revoked) {
        // Zugriff entzogen: lokale Kopie der fremden Daten löschen
        this.view = null;
        if (this.cache) this.cache.wipe();
        this.emit('revoked');
      }
      if (fatal) {
        this.setStatus('error', fatal);
        return;
      }
      this.setStatus('offline');
      const delay = Math.min(30000, 1000 * 2 ** this.retry);
      this.retry = Math.min(this.retry + 1, 5);
      this.retryTimer = setTimeout(() => this.connect(), delay);
    });
  }

  handle(msg) {
    switch (msg.t) {
      case 'frag': return this.onFrag(msg);
      case 'snapshot':
        this.view = msg.view;
        this.live = true;
        this.cachedAt = Date.now();
        this.retry = 0;
        this.setStatus('online');
        this.live = true;
        this.emit('snapshot', this.view);
        if (this.cache) { this.cache.saveView(this.view, 0); this.cache.prune(this.view); }
        this.resubscribe();
        this.prefetch();
        return undefined;
      case 'delta':
        if (this.view && msg.d) {
          mergeDelta(this.view, msg.d);
          this.emit('delta', msg.d);
          if (this.cache) {
            this.cache.saveView(this.view);
            for (const [id, n] of Object.entries(msg.d.notes || {})) if (n === null) this.cache.dropNote(id);
          }
        }
        return undefined;
      case 'ack': {
        const pnd = this.pending.get(msg.id);
        if (pnd) {
          this.pending.delete(msg.id);
          clearTimeout(pnd.timer);
          if (msg.ok) pnd.resolve(msg.result || {}); else pnd.reject(new Error(msg.error || 'Fehler'));
        }
        const bw = this.blobWaits.get(msg.id);
        if (bw && !msg.ok) { this.blobWaits.delete(msg.id); clearTimeout(bw.timer); bw.reject(new Error(msg.error || 'Datei nicht gefunden')); }
        return undefined;
      }
      case 'note.upd': {
        if (typeof msg.noteId !== 'string' || typeof msg.u !== 'string') return undefined;
        const u = fromB64(msg.u);
        const h = this.openNotes.get(msg.noteId);
        if (h) h.handlers.update(u);
        if (this.cache) this.cache.mergeNote(msg.noteId, u);
        return undefined;
      }
      case 'note.aw': {
        const h = this.openNotes.get(msg.noteId);
        if (h && h.handlers.awareness && typeof msg.u === 'string') h.handlers.awareness(fromB64(msg.u));
        return undefined;
      }
      case 'note.reset': {
        const h = this.openNotes.get(msg.noteId);
        if (h) { this.openNotes.delete(msg.noteId); h.handlers.reset(String(msg.reason || '')); }
        if (this.cache && msg.reason === 'access') this.cache.dropNote(msg.noteId);
        return undefined;
      }
      case 'blob.data': return this.onBlobData(msg);
      default: return undefined;
    }
  }

  onFrag(msg) {
    if (!Number.isInteger(msg.f) || !Number.isInteger(msg.i) || !Number.isInteger(msg.n) || typeof msg.s !== 'string' || msg.n < 1 || msg.n > 1024) return;
    let f = this.frags.get(msg.f);
    if (!f) {
      if (msg.i !== 0 || this.frags.size >= 4) return;
      f = { n: msg.n, parts: [], size: 0 };
      this.frags.set(msg.f, f);
    }
    if (msg.i !== f.parts.length || msg.n !== f.n) { this.frags.delete(msg.f); return; }
    f.parts.push(msg.s);
    f.size += msg.s.length;
    if (f.size > MAX_FRAGMENTED) { this.frags.delete(msg.f); return; }
    if (f.parts.length === f.n) {
      this.frags.delete(msg.f);
      let inner;
      try { inner = JSON.parse(f.parts.join('')); } catch { return; }
      if (inner && typeof inner.t === 'string' && inner.t !== 'frag') this.handle(inner);
    }
  }

  failPending(reason) {
    for (const [, pnd] of this.pending) { clearTimeout(pnd.timer); pnd.reject(new Error(reason)); }
    this.pending.clear();
    for (const [, bw] of this.blobWaits) { clearTimeout(bw.timer); bw.reject(new Error(reason)); }
    this.blobWaits.clear();
  }

  sendRaw(msg) {
    if (!this.sock || this.sock.readyState !== 1) throw new Error('Keine Verbindung zum Host');
    this.sock.send(JSON.stringify(msg));
  }

  request(t, payload = {}, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.status !== 'online') return reject(new Error('Keine Verbindung zum Host'));
      const id = this.seq++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Der Host antwortet nicht')); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sock.send(JSON.stringify({ ...payload, t, id }));
    });
  }

  op(op) {
    return this.request('op', { op });
  }

  // --------------------------------------------------------- Notizen --
  /** Öffnet eine Notiz zum (Mit-)Bearbeiten. Ohne Verbindung: letzter Stand zum Lesen. */
  async openNote(noteId, handlers) {
    this.openNotes.set(noteId, { handlers, queue: [], queued: 0 });
    if (this.status === 'online') {
      const r = await this.request('note.sub', { noteId });
      const state = fromB64(r.state);
      if (this.cache) this.cache.saveNote(noteId, r.rev, state);
      return { state, live: true };
    }
    const c = this.cache ? this.cache.loadNote(noteId) : null;
    if (!c) {
      this.openNotes.delete(noteId);
      throw new Error('Diese Notiz ist ohne Verbindung zum Host noch nicht verfügbar.');
    }
    return { state: fromB64(c.y), live: false };
  }

  closeNote(noteId) {
    this.openNotes.delete(noteId);
    if (this.status === 'online') { try { this.sendRaw({ t: 'note.unsub', noteId }); } catch { /* egal */ } }
  }

  noteUpdate(noteId, update) {
    const h = this.openNotes.get(noteId);
    if (this.cache) this.cache.mergeNote(noteId, update);
    if (this.status === 'online') {
      this.sendRaw({ t: 'note.upd', noteId, u: toB64(update) });
      return;
    }
    // Kurz getrennt: Änderungen merken und nach dem Wiederverbinden senden (Yjs fügt sie korrekt zusammen).
    if (h && h.queued + update.length <= MAX_QUEUED_NOTE_BYTES) { h.queue.push(update); h.queued += update.length; return; }
    throw new Error('Keine Verbindung zum Host');
  }

  noteAwareness(noteId, update) {
    if (this.status !== 'online' || update.length > 60000) return;
    try { this.sendRaw({ t: 'note.aw', noteId, u: toB64(update) }); } catch { /* egal */ }
  }

  async resubscribe() {
    for (const [noteId, h] of this.openNotes) {
      try {
        const r = await this.request('note.sub', { noteId });
        const state = fromB64(r.state);
        if (this.cache) this.cache.saveNote(noteId, r.rev, state);
        if (h.handlers.state) h.handlers.state(state);
        const queued = h.queue.splice(0);
        h.queued = 0;
        for (const u of queued) this.sendRaw({ t: 'note.upd', noteId, u: toB64(u) });
      } catch {
        if (this.openNotes.get(noteId) === h) { this.openNotes.delete(noteId); h.handlers.reset('unavailable'); }
      }
    }
  }

  /** Lädt im Hintergrund alle Notizen (und deren Bilder) für das Lesen ohne Verbindung. */
  async prefetch() {
    if (!this.cache || !this.view) return;
    const run = ++this.prefetchRun;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(1500);
    let budget = PREFETCH_BLOB_BUDGET - this.cache.blobs.totalBytes();
    const notes = Object.values(this.view.notes || {}).filter((n) => !n.trashed).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const n of notes) {
      if (run !== this.prefetchRun || this.status !== 'online' || this.stopped) return;
      try {
        let cached = this.cache.loadNote(n.id);
        if (!cached || cached.rev !== n.rev) {
          const r = await this.request('note.get', { noteId: n.id });
          this.cache.saveNote(n.id, r.rev, fromB64(r.state));
          cached = { y: r.state };
          await wait(30);
        }
        if (budget > 0) {
          const d = new Y.Doc();
          Y.applyUpdate(d, fromB64(cached.y));
          for (const id of blobRefs(yDocToJson(d))) {
            if (this.cache.blobs.has(id) || budget <= 0) continue;
            const b = await this.getBlob(id);
            budget -= b.data.length;
          }
          d.destroy();
        }
      } catch { /* nächster Versuch beim nächsten Verbinden */ }
    }
  }

  // ---------------------------------------------------------- Dateien --
  async getBlob(blobId) {
    if (this.cache && this.cache.blobs.has(blobId)) {
      try { return this.cache.blobs.get(blobId); } catch { this.cache.blobs.delete(blobId); }
    }
    if (this.status !== 'online') throw new Error('Datei ist ohne Verbindung zum Host nicht verfügbar.');
    const result = await new Promise((resolve, reject) => {
      const id = this.seq++;
      const timer = setTimeout(() => { this.blobWaits.delete(id); reject(new Error('Der Host antwortet nicht')); }, 120000);
      this.blobWaits.set(id, { parts: [], received: 0, resolve, reject, timer });
      this.sendRaw({ t: 'blob.get', id, blob: blobId });
    });
    if (this.cache) this.cache.blobs.put(result.data, result.mime, blobId);
    return result;
  }

  onBlobData(msg) {
    const w = this.blobWaits.get(msg.id);
    if (!w) return;
    if (msg.i !== w.parts.length || typeof msg.d !== 'string' || !Number.isInteger(msg.size) || msg.size > 200 * 1024 * 1024) {
      this.blobWaits.delete(msg.id); clearTimeout(w.timer); w.reject(new Error('Übertragung fehlerhaft'));
      return;
    }
    const buf = Buffer.from(msg.d, 'base64');
    w.parts.push(buf);
    w.received += buf.length;
    if (w.parts.length === msg.n) {
      this.blobWaits.delete(msg.id);
      clearTimeout(w.timer);
      if (w.received !== msg.size) w.reject(new Error('Übertragung unvollständig'));
      else w.resolve({ data: Buffer.concat(w.parts), mime: String(msg.mime || 'application/octet-stream') });
    }
  }

  async putBlob(buf, mime) {
    const data = Buffer.from(buf);
    const { upload } = await this.request('blob.begin', { size: data.length, mime });
    for (let i = 0; i * BLOB_CHUNK_BYTES < data.length || (i === 0 && data.length === 0); i++) {
      this.sendRaw({ t: 'blob.chunk', upload, i, d: data.subarray(i * BLOB_CHUNK_BYTES, (i + 1) * BLOB_CHUNK_BYTES).toString('base64') });
      if (data.length === 0) break;
      // Nicht schneller senden, als der Host annimmt (Ratenlimit)
      if (i % 40 === 39) await new Promise((r) => setTimeout(r, 800));
    }
    const r = await this.request('blob.end', { upload }, 120000);
    if (this.cache) this.cache.blobs.put(data, mime, r.blob);
    return r.blob;
  }

  isImageMime(m) { return IMAGE_MIME.test(m); }
}

module.exports = { pair, RemoteWorkspace, mergeDelta };
