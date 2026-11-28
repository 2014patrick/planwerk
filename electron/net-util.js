'use strict';
const os = require('os');
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

/** Fingerprint-Darstellungen: "AB:CD:…" (Node) <-> base64url (Verbindungscode). */
function fpToB64(fpColonHex) {
  return Buffer.from(fpColonHex.replace(/:/g, ''), 'hex').toString('base64url');
}
function fpFromB64(b64) {
  const buf = Buffer.from(b64, 'base64url');
  if (buf.length !== 32) throw new Error('Fingerabdruck ungültig');
  return buf.toString('hex').toUpperCase().match(/.{2}/g).join(':');
}
function fpEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a.replace(/:/g, ''), 'hex');
  const y = Buffer.from(b.replace(/:/g, ''), 'hex');
  return x.length === 32 && y.length === 32 && crypto.timingSafeEqual(x, y);
}
/** Kurzform zum Vergleichen am Bildschirm, z. B. "EEEF 0EC1 928B 56A0". */
function fpShort(fpColonHex) {
  return fpColonHex.replace(/:/g, '').slice(0, 16).match(/.{4}/g).join(' ');
}

function derToPem(der) {
  const b64 = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

async function generateHostCertificate() {
  const selfsigned = require('selfsigned');
  const notBeforeDate = new Date(Date.now() - 60 * 60 * 1000);
  const notAfterDate = new Date(notBeforeDate);
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 10);
  const pems = await selfsigned.generate(
    [{ name: 'commonName', value: 'Planwerk Host' }, { name: 'organizationName', value: 'Sphere Interactive' }],
    {
      keyType: 'ec', curve: 'P-256', algorithm: 'sha256', notBeforeDate, notAfterDate,
      // Das Zertifikat ist sein eigener Vertrauensanker (Clients pinnen genau
      // dieses Zertifikat). BoringSSL (Electron) verlangt dafür CA:TRUE.
      extensions: [
        { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
        { name: 'keyUsage', digitalSignature: true, keyCertSign: true, critical: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: [{ type: 2, value: 'planwerk.local' }] },
      ],
    },
  );
  const fingerprint = new crypto.X509Certificate(pems.cert).fingerprint256;
  return { key: pems.private, cert: pems.cert, fingerprint };
}

/** Lokale IPv4/IPv6-Adressen, die andere Geräte im Netz erreichen können. */
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.internal) continue;
      if (a.family === 'IPv4' || a.family === 4) out.push({ address: a.address, iface: name, family: 4 });
    }
  }
  // private Netze zuerst
  const score = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : /^169\.254\./.test(ip) ? 9 : 5);
  return out.sort((a, b) => score(a.address) - score(b.address));
}

const HOSTNAME_RE = /^(?=.{1,253}$)([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
function validHost(h) {
  return typeof h === 'string' && (net.isIP(h) !== 0 || HOSTNAME_RE.test(h));
}

function buildConnectionString({ host, port, fingerprint, invite, name }) {
  const h = net.isIPv6(host) ? `[${host}]` : host;
  const params = new URLSearchParams({ fp: fpToB64(fingerprint), code: invite });
  if (name) params.set('name', name.slice(0, 60));
  return `planwerk://${h}:${port}/?${params.toString()}`;
}

function parseConnectionString(s) {
  if (typeof s !== 'string' || s.length > 600) throw new Error('Verbindungscode ungültig');
  const trimmed = s.trim();
  if (!/^planwerk:\/\//i.test(trimmed)) throw new Error('Der Verbindungscode muss mit «planwerk://» beginnen.');
  let u;
  try { u = new URL(trimmed); } catch { throw new Error('Verbindungscode ungültig'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port);
  if (!validHost(host)) throw new Error('Adresse im Verbindungscode ungültig');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port im Verbindungscode ungültig');
  const fp = u.searchParams.get('fp');
  const code = u.searchParams.get('code');
  if (!fp || !code || !/^[A-Za-z0-9_-]{10,100}$/.test(code)) throw new Error('Verbindungscode unvollständig');
  return { host, port, fingerprint: fpFromB64(fp), invite: code, name: (u.searchParams.get('name') || '').slice(0, 60) };
}

/**
 * Holt das Zertifikat des Hosts und prüft den Fingerabdruck, BEVOR irgendetwas
 * übertragen wird. Stimmt er nicht, wird sofort abgebrochen (Schutz vor
 * Man-in-the-Middle).
 */
function probeCertificate(host, port, expectedFp, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({
      host, port, rejectUnauthorized: false, minVersion: 'TLSv1.3',
      servername: net.isIP(host) ? undefined : host,
    });
    const timer = setTimeout(() => { sock.destroy(); reject(new Error(`Host ${host}:${port} antwortet nicht. Ist der Host-Modus aktiv und die Firewall offen?`)); }, timeoutMs);
    sock.once('secureConnect', () => {
      clearTimeout(timer);
      const cert = sock.getPeerCertificate(true);
      sock.destroy();
      if (!cert || !cert.raw || !fpEqual(cert.fingerprint256, expectedFp)) {
        return reject(Object.assign(new Error('Sicherheitswarnung: Der Fingerabdruck des Hosts stimmt nicht. Verbindung abgebrochen.'), { code: 'FINGERPRINT' }));
      }
      resolve(derToPem(cert.raw));
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ECONNREFUSED' ? `Verbindung zu ${host}:${port} abgelehnt. Ist der Host-Modus aktiv?` : `Verbindung fehlgeschlagen: ${e.message}`));
    });
  });
}

function normalizeIp(ip) {
  if (!ip) return '?';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

module.exports = {
  fpToB64, fpFromB64, fpEqual, fpShort, derToPem, generateHostCertificate, lanAddresses, validHost,
  buildConnectionString, parseConnectionString, probeCertificate, normalizeIp,
};
