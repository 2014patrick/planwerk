'use strict';
/**
 * Verknüpfungen mit anderen Sphere-Apps auf demselben PC.
 *
 * Planwerk legt für jede eingeschaltete Verknüpfung eine verschlüsselte Datei
 * in einen gemeinsamen, lokalen Ordner (nicht synchronisiert):
 *   %LOCALAPPDATA%\Sphere Interactive\Verknuepfungen\
 *     planwerk-zenit.slk   Fälligkeiten als Kalender (iCalendar)
 *     planwerk-orbit.slk   Projekte und offene Aufgaben zum Buchen
 *   Rückmeldungen der anderen Apps (z. B. gebuchte Zeit):
 *     zenit-planwerk.slk, orbit-planwerk.slk
 *
 * Format: "SLNK" | 0x01 | IV(12) | TAG(16) | AES-256-GCM(JSON)
 *         AAD = "sphere-link:v1:<von>:<an>"
 * Der Schlüssel (256 Bit) wird einmal als Verknüpfungscode in die andere App
 * eingefügt. Ohne Code kann niemand die Dateien lesen oder fälschen.
 *
 * Mail → Planwerk läuft über Links «planwerk://aufgabe?…». Planwerk öffnet
 * damit nur die Schnell-Erfassung – hinzugefügt wird erst nach Bestätigung.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./secure-file');

const MAGIC = Buffer.from('SLNK');
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function linkDir() {
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'Sphere Interactive', 'Verknuepfungen');
}

function b32(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Verknüpfungscode zum Einfügen in die andere App, z. B. «SL1-ZENIT-ABCD-…». */
function linkCode(target, key) {
  return `SL1-${target.toUpperCase()}-${b32(key).match(/.{1,4}/g).join('-')}`;
}

function seal(key, from, to, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(`sphere-link:v1:${from}:${to}`));
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj), 'utf8')), c.final()]);
  return Buffer.concat([MAGIC, Buffer.from([1]), iv, c.getAuthTag(), ct]);
}

function open(key, from, to, buf) {
  if (buf.length < 33 || !buf.subarray(0, 4).equals(MAGIC) || buf[4] !== 1) throw new Error('Keine Verknüpfungsdatei');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(5, 17));
  d.setAAD(Buffer.from(`sphere-link:v1:${from}:${to}`));
  d.setAuthTag(buf.subarray(17, 33));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(33)), d.final()]).toString('utf8'));
}

// ------------------------------------------------------------ iCalendar --
function icsEscape(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function fold(line) {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ch; } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const pad = (n) => String(n).padStart(2, '0');
const utcStamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const RRULE = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' };

/**
 * Fälligkeiten des Arbeitsbereichs als iCalendar.
 * @param {object} data   Arbeitsbereich
 * @param {object} o      { onlyMine: Nur mir zugewiesene oder niemandem zugewiesene }
 */
function buildIcs(data, { onlyMine = false, now = new Date() } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sphere Interactive//Planwerk//DE', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Planwerk', 'X-WR-CALDESC:Fälligkeiten aus Planwerk'];
  const stamp = utcStamp(now);
  const me = data.owner && data.owner.id;
  let count = 0;
  for (const p of Object.values(data.projects || {})) {
    if (p.archived) continue;
    for (const t of Object.values(p.tasks || {})) {
      if (!t.due || t.done) continue;
      if (onlyMine && t.assignees && t.assignees.length && !t.assignees.includes(me)) continue;
      const [y, m, d] = t.due.split('-').map(Number);
      lines.push('BEGIN:VEVENT', `UID:${t.id}@planwerk.sphere-interactive`, `DTSTAMP:${stamp}`);
      if (t.time) {
        const [hh, mm] = t.time.split(':').map(Number);
        const start = new Date(y, m - 1, d, hh, mm);
        lines.push(`DTSTART:${utcStamp(start)}`, 'DURATION:PT30M');
      } else {
        const next = new Date(Date.UTC(y, m - 1, d + 1));
        lines.push(`DTSTART;VALUE=DATE:${t.due.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`);
      }
      if (t.repeat && RRULE[t.repeat]) lines.push(`RRULE:${RRULE[t.repeat]}`);
      const prio = t.priority < 4 ? `P${t.priority} · ` : '';
      lines.push(fold(`SUMMARY:${icsEscape(prio + t.title)}`));
      const desc = [`Projekt: ${p.inbox ? 'Eingang' : p.title}`, t.description ? t.description.slice(0, 1500) : ''].filter(Boolean).join('\n');
      lines.push(fold(`DESCRIPTION:${icsEscape(desc)}`));
      lines.push(fold(`URL:planwerk://oeffnen?projekt=${encodeURIComponent(p.id)}&aufgabe=${encodeURIComponent(t.id)}`));
      const cats = (t.labels || []).map((l) => data.labels && data.labels[l] && data.labels[l].name).filter(Boolean);
      if (cats.length) lines.push(fold(`CATEGORIES:${cats.map(icsEscape).join(',')}`));
      lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
      count++;
    }
  }
  lines.push('END:VCALENDAR');
  return { ics: lines.join('\r\n') + '\r\n', count };
}

/** Projekte und offene Aufgaben für Orbit (Zeiterfassung). */
function buildOrbitFeed(data) {
  const projects = [];
  const tasks = [];
  for (const p of Object.values(data.projects || {})) {
    if (p.archived) continue;
    projects.push({ id: p.id, title: p.inbox ? 'Eingang' : p.title, color: p.color, inbox: !!p.inbox });
    for (const s of p.sections) {
      for (const tid of s.taskIds) {
        const t = p.tasks[tid];
        if (!t || t.done) continue;
        tasks.push({ id: t.id, projectId: p.id, title: t.title, list: s.title || '', due: t.due, priority: t.priority });
      }
    }
  }
  return { projects, tasks };
}

class Integrations {
  /**
   * @param {object} o
   * @param {() => object} o.getSettings   localState.integrations
   * @param {(s) => void} o.saveSettings
   * @param {() => object} o.getData       lokaler Arbeitsbereich
   * @param {(evt) => void} o.onChange     Status für die Oberfläche
   * @param {string} [o.dir]
   */
  constructor({ getSettings, saveSettings, getData, onChange = () => {}, dir = linkDir() }) {
    this.getSettings = getSettings;
    this.saveSettings = saveSettings;
    this.getData = getData;
    this.onChange = onChange;
    this.dir = dir;
    this.timer = null;
    this.lastWrite = {};
    this.orbitTimes = {};
    this.poll = setInterval(() => this.readReplies(), 30 * 1000);
    if (this.poll.unref) this.poll.unref();
  }

  settings() {
    const s = this.getSettings() || {};
    return { zenit: { enabled: false, onlyMine: false, ...(s.zenit || {}) }, orbit: { enabled: false, ...(s.orbit || {}) }, mail: { enabled: false, ...(s.mail || {}) } };
  }

  file(from, to) { return path.join(this.dir, `${from}-${to}.slk`); }

  enable(kind, opts = {}) {
    const s = this.settings();
    if (!['zenit', 'orbit', 'mail'].includes(kind)) throw new Error('Unbekannte Verknüpfung');
    const cur = s[kind];
    const next = { ...cur, ...opts, enabled: true };
    if (kind !== 'mail' && !next.key) { next.key = crypto.randomBytes(32).toString('base64'); next.createdAt = Date.now(); }
    s[kind] = next;
    this.saveSettings(s);
    this.writeNow();
    return this.status();
  }

  disable(kind) {
    const s = this.settings();
    if (!s[kind]) throw new Error('Unbekannte Verknüpfung');
    s[kind] = { ...s[kind], enabled: false };
    this.saveSettings(s);
    if (kind !== 'mail') { try { fs.rmSync(this.file('planwerk', kind), { force: true }); } catch { /* egal */ } }
    return this.status();
  }

  /** Neuer Schlüssel – der alte Code funktioniert danach nicht mehr. */
  renew(kind) {
    const s = this.settings();
    if (!s[kind] || kind === 'mail') throw new Error('Unbekannte Verknüpfung');
    s[kind] = { ...s[kind], key: crypto.randomBytes(32).toString('base64'), createdAt: Date.now() };
    this.saveSettings(s);
    this.writeNow();
    return this.status();
  }

  code(kind) {
    const s = this.settings()[kind];
    if (!s || !s.key) throw new Error('Verknüpfung ist nicht eingerichtet');
    return linkCode(kind, Buffer.from(s.key, 'base64'));
  }

  schedule() {
    const s = this.settings();
    if (!s.zenit.enabled && !s.orbit.enabled) return;
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.writeNow(); }, 4000);
  }

  writeNow() {
    const s = this.settings();
    const data = this.getData();
    if (!data) return;
    try {
      if (s.zenit.enabled && s.zenit.key) {
        const { ics, count } = buildIcs(data, { onlyMine: s.zenit.onlyMine });
        fs.mkdirSync(this.dir, { recursive: true });
        writeAtomic(this.file('planwerk', 'zenit'), seal(Buffer.from(s.zenit.key, 'base64'), 'planwerk', 'zenit', {
          v: 1, from: 'planwerk', to: 'zenit', at: new Date().toISOString(), calendar: { name: 'Planwerk', color: '#e8a530' }, ics,
        }));
        this.lastWrite.zenit = { at: Date.now(), count };
      }
      if (s.orbit.enabled && s.orbit.key) {
        const feed = buildOrbitFeed(data);
        fs.mkdirSync(this.dir, { recursive: true });
        writeAtomic(this.file('planwerk', 'orbit'), seal(Buffer.from(s.orbit.key, 'base64'), 'planwerk', 'orbit', {
          v: 1, from: 'planwerk', to: 'orbit', at: new Date().toISOString(), ...feed,
        }));
        this.lastWrite.orbit = { at: Date.now(), count: feed.tasks.length };
      }
    } catch (e) {
      this.lastError = e.message;
    }
    this.readReplies();
  }

  /** Rückmeldungen der anderen Apps lesen (z. B. in Orbit gebuchte Zeit). */
  readReplies() {
    const s = this.settings();
    const read = (kind) => {
      if (!s[kind].enabled || !s[kind].key) return null;
      try { return open(Buffer.from(s[kind].key, 'base64'), kind, 'planwerk', fs.readFileSync(this.file(kind, 'planwerk'))); } catch { return null; }
    };
    const z = read('zenit');
    const o = read('orbit');
    const before = JSON.stringify(this.orbitTimes);
    this.replies = { zenit: z ? { at: z.at, version: z.version } : null, orbit: o ? { at: o.at, version: o.version, capabilities: o.capabilities || [] } : null };
    const times = {};
    if (o && o.bookings && typeof o.bookings === 'object') {
      for (const [taskId, min] of Object.entries(o.bookings)) if (/^[A-Za-z0-9_-]{1,40}$/.test(taskId) && Number.isFinite(min) && min >= 0) times[taskId] = Math.round(min);
    }
    this.orbitTimes = times;
    if (JSON.stringify(times) !== before) this.onChange({ type: 'orbitTimes' });
  }

  status() {
    const s = this.settings();
    return {
      dir: this.dir,
      zenit: { enabled: s.zenit.enabled, onlyMine: !!s.zenit.onlyMine, createdAt: s.zenit.createdAt || null, lastWrite: this.lastWrite.zenit || null, reply: this.replies ? this.replies.zenit : null },
      orbit: { enabled: s.orbit.enabled, createdAt: s.orbit.createdAt || null, lastWrite: this.lastWrite.orbit || null, reply: this.replies ? this.replies.orbit : null },
      mail: { enabled: s.mail.enabled },
      error: this.lastError || null,
    };
  }

  close() { clearInterval(this.poll); clearTimeout(this.timer); }
}

/**
 * Liest einen Link planwerk://… (aus Mail, Zenit oder einem Einladungscode).
 * Gibt nur harmlose Absichten zurück – ausgeführt wird erst nach Bestätigung.
 */
function parseAppUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 8000 || !/^planwerk:\/\//i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const p = (k) => (u.searchParams.get(k) || '').slice(0, 5000);
  if (host === 'aufgabe' || host === 'task') {
    const title = p('titel') || p('title');
    if (!title.trim()) return null;
    return {
      type: 'task',
      title: title.replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, 300),
      description: (p('notiz') || p('beschreibung') || p('description')).slice(0, 5000),
      source: (p('quelle') || p('source')).slice(0, 40),
      link: /^(https?:|mailto:)/i.test(p('link')) ? p('link').slice(0, 2000) : '',
    };
  }
  if (host === 'oeffnen' || host === 'open') {
    const task = p('aufgabe') || p('task');
    const project = p('projekt') || p('project');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(task)) return null;
    return { type: 'open-task', taskId: task, projectId: /^[A-Za-z0-9_-]{1,40}$/.test(project) ? project : null };
  }
  // Einladungscode eines Hosts: planwerk://<adresse>:<port>/?fp=…&code=…
  if (u.searchParams.get('fp') && u.searchParams.get('code')) return { type: 'connect', code: raw.slice(0, 600) };
  return null;
}

module.exports = { Integrations, buildIcs, buildOrbitFeed, linkCode, seal, open, parseAppUrl, linkDir };
