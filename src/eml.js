// Liest eine E-Mail-Datei (.eml) – für «aus einer E-Mail eine Aufgabe machen».
// Bewusst einfach: Kopfzeilen, Betreff, Absender, Datum und der Text.

function decodeWords(s) {
  // RFC 2047: =?UTF-8?B?…?= und =?ISO-8859-1?Q?…?=
  // Leerraum zwischen zwei kodierten Wörtern fällt weg, sonst bleibt er erhalten.
  return String(s || '').replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, cs, enc, text) => {
    try {
      let bytes;
      if (enc.toUpperCase() === 'B') bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      else bytes = qpBytes(text.replace(/_/g, ' '));
      return new TextDecoder(cs.toLowerCase(), { fatal: false }).decode(bytes);
    } catch { return text; }
  });
}

function qpBytes(s) {
  const out = [];
  const str = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(str.slice(i + 1, i + 3))) { out.push(parseInt(str.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(str.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

function parseHeaders(raw) {
  const headers = {};
  const lines = raw.replace(/\r\n/g, '\n').replace(/\n[ \t]+/g, ' ').split('\n');
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] ||= l.slice(i + 1).trim();
  }
  return headers;
}

function split(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  if (!m) return { head: raw, body: '' };
  return { head: raw.slice(0, m.index), body: raw.slice(m.index + m[0].length) };
}

function param(h, name) {
  const m = String(h || '').match(new RegExp(`${name}\\s*=\\s*"?([^";]+)"?`, 'i'));
  return m ? m[1].trim() : '';
}

function decodeBody(body, headers) {
  const enc = (headers['content-transfer-encoding'] || '').toLowerCase();
  const charset = param(headers['content-type'], 'charset') || 'utf-8';
  let bytes;
  if (enc === 'base64') {
    try { bytes = Uint8Array.from(atob(body.replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0)); } catch { bytes = new TextEncoder().encode(body); }
  } else if (enc === 'quoted-printable') bytes = qpBytes(body);
  else bytes = Uint8Array.from(body, (c) => c.charCodeAt(0) & 0xff);
  try { return new TextDecoder(charset.toLowerCase(), { fatal: false }).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,head').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p,div,tr,li,h1,h2,h3').forEach((n) => n.append('\n'));
  return (doc.body ? doc.body.textContent : '').replace(/\n{3,}/g, '\n\n').trim();
}

function findText(raw, depth = 0) {
  const { head, body } = split(raw);
  const h = parseHeaders(head);
  const type = (h['content-type'] || 'text/plain').toLowerCase();
  if (type.startsWith('multipart/') && depth < 5) {
    const boundary = param(h['content-type'], 'boundary');
    if (!boundary) return null;
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith('--'));
    let html = null;
    for (const p of parts) {
      const r = findText(p.replace(/^\r?\n/, ''), depth + 1);
      if (r && r.kind === 'plain') return r;
      if (r && r.kind === 'html' && !html) html = r;
    }
    return html;
  }
  if (type.startsWith('text/plain')) return { kind: 'plain', text: decodeBody(body, h) };
  if (type.startsWith('text/html')) return { kind: 'html', text: htmlToText(decodeBody(body, h)) };
  return null;
}

/** @returns {{subject: string, from: string, date: string, text: string}} */
export function parseEml(raw) {
  const { head } = split(raw);
  const h = parseHeaders(head);
  const body = findText(raw);
  return {
    subject: decodeWords(h.subject || '').trim() || '(ohne Betreff)',
    from: decodeWords(h.from || '').trim(),
    date: h.date || '',
    text: body ? body.text.trim() : '',
  };
}

/** Beschreibung für die Aufgabe (gekürzt). */
export function emlDescription(m) {
  const d = m.date ? new Date(m.date) : null;
  const when = d && !Number.isNaN(d.getTime()) ? d.toLocaleString('de-CH', { dateStyle: 'medium', timeStyle: 'short' }) : m.date;
  const lines = [m.from ? `Von: ${m.from}` : '', when ? `Datum: ${when}` : ''].filter(Boolean);
  const text = m.text.length > 3000 ? `${m.text.slice(0, 3000)}…` : m.text;
  return `${lines.join('\n')}${text ? `\n\n${text}` : ''}`.trim();
}
