'use strict';
/**
 * Verbindung zu einem fremden Host (Client-Modus).
 *
 * Die Verbindung vertraut ausschliesslich dem beim Koppeln gepinnten
 * Zertifikat (Fingerabdruck). Ein anderes Zertifikat – z. B. durch einen
 * Angreifer im Netz – führt zum sofortigen Abbruch, ohne dass Zugangsdaten
 * übertragen werden.
 */
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { PROTOCOL_VERSION, MAX_MESSAGE_BYTES } = require('./config');
const { fpEqual, parseConnectionString, probeCertificate } = require('./net-util');

function mergeDelta(view, d) {
  for (const k of ['projects', 'notebooks', 'notes']) {
    if (!d[k]) continue;
    for (const [key, v] of Object.entries(d[k])) {
      if (v === null) delete view[k][key];
      else view[k][key] = v;
    }
  }
  if (d.labels) view.labels = d.labels;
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
  constructor(profile) {
    super();
    this.profile = profile;
    this.sock = null;
    this.view = null;
    this.status = 'offline'; // offline | connecting | online | error
    this.error = null;
    this.stopped = true;
    this.retry = 0;
    this.retryTimer = null;
    this.pending = new Map();
    this.seq = 1;
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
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
      switch (msg.t) {
        case 'snapshot':
          this.view = msg.view;
          this.retry = 0;
          this.setStatus('online');
          this.emit('snapshot', this.view);
          break;
        case 'delta':
          if (this.view && msg.d) {
            mergeDelta(this.view, msg.d);
            this.emit('delta', msg.d);
          }
          break;
        case 'ack': {
          const pnd = this.pending.get(msg.id);
          if (pnd) {
            this.pending.delete(msg.id);
            clearTimeout(pnd.timer);
            if (msg.ok) pnd.resolve(msg.result || {}); else pnd.reject(new Error(msg.error || 'Fehler'));
          }
          break;
        }
        case 'error':
          if (['auth', 'version', 'denied'].includes(msg.code)) fatal = msg.message;
          break;
        default:
      }
    });
    sock.on('error', (e) => {
      if (isCertError(e)) fatal = 'Sicherheitswarnung: Das Zertifikat des Hosts hat sich geändert. Verbindung blockiert – möglicherweise gibt sich ein anderes Gerät als Host aus. Wenn der Host neu eingerichtet wurde, entferne die Verbindung und koppel neu.';
    });
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.failPending('Verbindung unterbrochen');
      if (this.stopped) return;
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

  failPending(reason) {
    for (const [, pnd] of this.pending) { clearTimeout(pnd.timer); pnd.reject(new Error(reason)); }
    this.pending.clear();
  }

  op(op) {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.status !== 'online') return reject(new Error('Keine Verbindung zum Host'));
      const id = this.seq++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Der Host antwortet nicht')); }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.sock.send(JSON.stringify({ t: 'op', id, op }));
    });
  }
}

module.exports = { pair, RemoteWorkspace, mergeDelta };
