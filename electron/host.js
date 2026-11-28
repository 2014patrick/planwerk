'use strict';
/**
 * Host-Server: Andere Planwerk-Geräte verbinden sich hierher.
 *
 * Sicherheit:
 *  - Nur TLS 1.3 (selbst erzeugtes Zertifikat, Clients pinnen den Fingerabdruck)
 *  - Beitritt nur mit einmaligem, ablaufendem Einladungscode
 *    + (Standard) ausdrückliche Bestätigung am Host
 *  - Danach Anmeldung mit 256-Bit-Gerätegeheimnis (nur Hash gespeichert)
 *  - Sperre nach wiederholten Fehlversuchen pro IP, Nachrichten-Ratenlimit,
 *    Grössenlimit, keine Kompression, Zeitlimit für die Anmeldung
 *  - Jede Operation wird mit den Rechten des Geräts geprüft
 *  - Geräte sehen nur freigegebene Projekte / Notizbücher
 */
const https = require('https');
const { WebSocketServer } = require('ws');
const { PROTOCOL_VERSION, MAX_MESSAGE_BYTES } = require('./config');
const { OpError } = require('./model');
const { normalizeIp } = require('./net-util');

const AUTH_TIMEOUT_MS = 15000;
const APPROVAL_TIMEOUT_MS = 120000;
const MAX_CONNECTIONS = 64;
const MAX_UNAUTH_PER_IP = 4;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 5;
const BAN_MS = 15 * 60 * 1000;

class HostServer {
  /**
   * @param {object} o
   * @param {import('./model').Workspace} o.workspace
   * @param {(req)=>Promise<boolean>} o.onJoinRequest
   * @param {(evt)=>void} o.onEvent           Log/Statusmeldungen für die UI
   * @param {()=>void} o.onPresenceChange     Gerät online/offline
   * @param {string} o.appVersion
   */
  constructor(o) {
    this.workspace = o.workspace;
    this.onJoinRequest = o.onJoinRequest;
    this.onEvent = o.onEvent || (() => {});
    this.onPresenceChange = o.onPresenceChange || (() => {});
    this.appVersion = o.appVersion;
    this.server = null;
    this.wss = null;
    this.conns = new Set();
    this.fails = new Map();
    this.port = null;
    this.heartbeat = null;
  }

  get running() { return !!this.server && this.server.listening; }

  start({ port, key, cert }) {
    if (this.running) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = https.createServer({
        key, cert, minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3',
        requestTimeout: 10000, headersTimeout: 8000,
      }, (req, res) => {
        // Kein HTTP-Inhalt – nur WebSocket.
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end('Not found');
      });
      server.on('tlsClientError', () => {});
      const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false, clientTracking: false });
      server.on('upgrade', (req, socket, head) => {
        const ip = normalizeIp(req.socket.remoteAddress);
        const reject_ = (code, text) => {
          socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
          socket.destroy();
        };
        if (req.url !== '/planwerk') return reject_(404, 'Not Found');
        if (this.isBanned(ip)) return reject_(429, 'Too Many Requests');
        if (this.conns.size >= MAX_CONNECTIONS) return reject_(503, 'Service Unavailable');
        let unauth = 0;
        for (const c of this.conns) if (c.ip === ip && c.state !== 'authed') unauth++;
        if (unauth >= MAX_UNAUTH_PER_IP) return reject_(429, 'Too Many Requests');
        wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, ip));
      });
      server.once('error', (e) => {
        reject(new Error(e.code === 'EADDRINUSE' ? `Port ${port} ist bereits belegt. Wähle in den Einstellungen einen anderen Port.` : e.message));
      });
      server.listen(port, '0.0.0.0', () => {
        this.server = server;
        this.wss = wss;
        this.port = port;
        this.heartbeat = setInterval(() => this.beat(), 20000);
        this.onEvent({ type: 'started', port });
        resolve();
      });
    });
  }

  stop() {
    clearInterval(this.heartbeat);
    for (const c of this.conns) this.kill(c, 1001, 'Host wurde beendet');
    this.conns.clear();
    return new Promise((resolve) => {
      if (!this.server) return resolve();
      const s = this.server;
      this.server = null;
      this.wss = null;
      s.close(() => resolve());
      setTimeout(resolve, 1500);
      this.onEvent({ type: 'stopped' });
      this.onPresenceChange();
    });
  }

  // ------------------------------------------------------ Hilfsfunktionen --
  isBanned(ip) {
    const f = this.fails.get(ip);
    return !!f && f.bannedUntil > Date.now();
  }
  fail(ip, reason) {
    const t = Date.now();
    let f = this.fails.get(ip);
    if (!f || t - f.first > FAIL_WINDOW_MS) f = { count: 0, first: t, bannedUntil: 0 };
    f.count++;
    if (f.count >= FAIL_LIMIT) {
      f.bannedUntil = t + BAN_MS;
      this.onEvent({ type: 'banned', ip, reason });
    }
    this.fails.set(ip, f);
    this.onEvent({ type: 'auth-failed', ip, reason });
  }
  send(conn, msg) {
    if (conn.sock.readyState === 1) conn.sock.send(JSON.stringify(msg));
  }
  kill(conn, code, reason) {
    clearTimeout(conn.authTimer);
    try { conn.sock.close(code, String(reason).slice(0, 120)); } catch { /* egal */ }
    setTimeout(() => { try { conn.sock.terminate(); } catch { /* egal */ } }, 2000);
  }
  takeToken(conn) {
    const t = Date.now();
    conn.tokens = Math.min(200, conn.tokens + ((t - conn.lastRefill) / 1000) * 40);
    conn.lastRefill = t;
    if (conn.tokens < 1) return false;
    conn.tokens -= 1;
    return true;
  }
  beat() {
    for (const c of this.conns) {
      if (!c.alive) { try { c.sock.terminate(); } catch { /* egal */ } continue; }
      c.alive = false;
      try { c.sock.ping(); } catch { /* egal */ }
    }
  }

  isOnline(deviceId) {
    for (const c of this.conns) if (c.state === 'authed' && c.deviceId === deviceId) return true;
    return false;
  }
  onlineCount() {
    const ids = new Set();
    for (const c of this.conns) if (c.state === 'authed') ids.add(c.deviceId);
    return ids.size;
  }

  // ----------------------------------------------------------- Verbindung --
  onConnection(sock, ip) {
    const conn = { sock, ip, state: 'new', deviceId: null, alive: true, tokens: 60, lastRefill: Date.now(), authTimer: null };
    this.conns.add(conn);
    conn.authTimer = setTimeout(() => this.kill(conn, 4001, 'Zeitüberschreitung bei der Anmeldung'), AUTH_TIMEOUT_MS);
    sock.on('pong', () => { conn.alive = true; });
    sock.on('error', () => {});
    sock.on('close', () => {
      clearTimeout(conn.authTimer);
      this.conns.delete(conn);
      if (conn.state === 'authed') {
        this.onEvent({ type: 'device-offline', deviceId: conn.deviceId });
        this.onPresenceChange();
      }
      if (conn.onClose) conn.onClose();
    });
    sock.on('message', (data, isBinary) => {
      conn.alive = true;
      if (isBinary) return this.kill(conn, 1003, 'Nur Text erlaubt');
      if (!this.takeToken(conn)) return this.kill(conn, 4008, 'Zu viele Anfragen');
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { return this.kill(conn, 1007, 'Ungültige Nachricht'); }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') return this.kill(conn, 1007, 'Ungültige Nachricht');
      if (conn.state === 'new') {
        if (msg.t !== 'hello') return this.kill(conn, 4002, 'Anmeldung erwartet');
        conn.state = 'hello';
        this.onHello(conn, msg).catch(() => this.kill(conn, 1011, 'Interner Fehler'));
        return;
      }
      if (conn.state !== 'authed') return;
      if (msg.t === 'op') return this.onOp(conn, msg);
      if (msg.t === 'ping') return this.send(conn, { t: 'pong' });
    });
  }

  async onHello(conn, msg) {
    if (msg.proto !== PROTOCOL_VERSION) {
      this.send(conn, { t: 'error', code: 'version', message: `Die Versionen passen nicht zusammen (Host: ${this.appVersion}). Bitte beide Geräte aktualisieren.` });
      return this.kill(conn, 4010, 'Version');
    }
    if (msg.mode === 'device') {
      const device = this.workspace.verifyDevice(msg.deviceId, msg.secret);
      if (!device) {
        this.fail(conn.ip, 'Gerät unbekannt oder gesperrt');
        this.send(conn, { t: 'error', code: 'auth', message: 'Dieses Gerät ist beim Host nicht (mehr) berechtigt.' });
        return this.kill(conn, 4003, 'Nicht berechtigt');
      }
      return this.authenticate(conn, device.id);
    }
    if (msg.mode === 'invite') {
      const userName = typeof msg.userName === 'string' ? msg.userName.trim().slice(0, 60) : '';
      const deviceName = typeof msg.deviceName === 'string' ? msg.deviceName.trim().slice(0, 60) : '';
      if (!userName || !deviceName) return this.kill(conn, 4002, 'Name fehlt');
      const invite = this.workspace.consumeInvite(msg.invite);
      if (!invite) {
        this.fail(conn.ip, 'Ungültiger Einladungscode');
        this.send(conn, { t: 'error', code: 'invite', message: 'Der Einladungscode ist ungültig, abgelaufen oder wurde schon benutzt.' });
        return this.kill(conn, 4003, 'Einladung ungültig');
      }
      if (this.workspace.data.settings.requireApproval) {
        conn.state = 'pending';
        clearTimeout(conn.authTimer);
        conn.authTimer = setTimeout(() => this.kill(conn, 4001, 'Keine Bestätigung'), APPROVAL_TIMEOUT_MS + 5000);
        this.send(conn, { t: 'pending' });
        let closed = false;
        conn.onClose = () => { closed = true; };
        const ok = await this.onJoinRequest({ userName, deviceName, ip: conn.ip, role: invite.role, timeoutMs: APPROVAL_TIMEOUT_MS, isClosed: () => closed });
        if (closed) return;
        if (!ok) {
          this.send(conn, { t: 'error', code: 'denied', message: 'Der Host hat die Anfrage abgelehnt.' });
          return this.kill(conn, 4004, 'Abgelehnt');
        }
      }
      const { deviceId, secret } = this.workspace.addDevice({ name: deviceName, userName, role: invite.role, ip: conn.ip });
      this.send(conn, { t: 'welcome', deviceId, secret, workspace: this.workspace.data.name, hostName: this.workspace.data.owner.name });
      this.onEvent({ type: 'device-added', deviceId, userName, deviceName });
      return this.authenticate(conn, deviceId);
    }
    return this.kill(conn, 4002, 'Unbekannte Anmeldung');
  }

  authenticate(conn, deviceId) {
    clearTimeout(conn.authTimer);
    for (const c of this.conns) {
      if (c !== conn && c.deviceId === deviceId) this.kill(c, 4009, 'Durch neue Verbindung ersetzt');
    }
    conn.state = 'authed';
    conn.deviceId = deviceId;
    this.workspace.touchDevice(deviceId, conn.ip);
    const actor = this.workspace.deviceActor(deviceId);
    this.send(conn, { t: 'snapshot', view: this.workspace.viewFor(actor), host: { version: this.appVersion } });
    this.onEvent({ type: 'device-online', deviceId, ip: conn.ip });
    this.onPresenceChange();
  }

  onOp(conn, msg) {
    const reqId = typeof msg.id === 'number' && Number.isSafeInteger(msg.id) ? msg.id : null;
    const actor = this.workspace.deviceActor(conn.deviceId);
    if (!actor) {
      this.send(conn, { t: 'error', code: 'auth', message: 'Der Zugriff wurde vom Host entzogen.' });
      return this.kill(conn, 4003, 'Entzogen');
    }
    try {
      const { result } = this.workspace.apply(msg.op, actor);
      this.send(conn, { t: 'ack', id: reqId, ok: true, result });
    } catch (e) {
      const message = e instanceof OpError ? e.message : 'Die Änderung konnte nicht gespeichert werden.';
      if (!(e instanceof OpError)) this.onEvent({ type: 'error', message: e.message });
      this.send(conn, { t: 'ack', id: reqId, ok: false, error: message });
    }
  }

  /** Verteilt Änderungen an alle verbundenen Geräte – jeweils gefiltert nach Rechten. */
  broadcast(aff) {
    for (const c of this.conns) {
      if (c.state !== 'authed') continue;
      const actor = this.workspace.deviceActor(c.deviceId);
      if (!actor) { this.kill(c, 4003, 'Entzogen'); continue; }
      const d = this.workspace.deltaFor(actor, aff);
      if (Object.keys(d).some((k) => d[k] !== undefined)) this.send(c, { t: 'delta', d });
    }
  }

  /** Nach Rollen- oder Freigabeänderung: Gerät bekommt einen frischen Stand. */
  resync(deviceId) {
    for (const c of this.conns) {
      if (c.state === 'authed' && c.deviceId === deviceId) {
        const actor = this.workspace.deviceActor(deviceId);
        if (!actor) this.kill(c, 4003, 'Entzogen');
        else this.send(c, { t: 'snapshot', view: this.workspace.viewFor(actor) });
      }
    }
  }

  disconnectDevice(deviceId, reason = 'Zugriff entzogen') {
    for (const c of this.conns) {
      if (c.deviceId === deviceId) {
        this.send(c, { t: 'error', code: 'auth', message: 'Der Host hat den Zugriff für dieses Gerät entfernt.' });
        this.kill(c, 4003, reason);
      }
    }
  }
}

module.exports = { HostServer };
