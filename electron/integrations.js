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
 * Format (sphere-link v1): "SLNK" | 0x01 | IV(12) | TAG(16) | AES-256-GCM(JSON)
 *         AAD = "sphere-link:v1:<von>:<an>"
 * Der Schlüssel (256 Bit) wird einmal als Verknüpfungscode in die andere App
 * eingefügt. Ohne Code kann niemand die Dateien lesen oder fälschen.
 * Verschlüsseln, Codes und Kanal-Dateien kommen aus dem gemeinsamen Verbund-Kern
 * (vendor/sphere-core/electron/suite, byte-gleich wie bis Planwerk 1.2).
 *
 * Kanal Planwerk → Zenit (planwerk-zenit.slk, für den Planer in Zenit):
 *   { v: 1, from: 'planwerk', to: 'zenit', at, calendar: { name: 'Planwerk', color }, ics }
 * Jede Aufgabe trägt als URL einen harmlosen Link «planwerk://oeffnen?v=2&aufgabe=…&projekt=…» –
 * ein Klick in Zenit öffnet die Aufgabe in Planwerk. Rückmeldung zenit-planwerk.slk: { v: 1, at, version }.
 *
 * Mail → Planwerk läuft über Links «planwerk://aufgabe?…». Planwerk öffnet
 * damit nur die Schnell-Erfassung – hinzugefügt wird erst nach Bestätigung.
 */
const vb = require('../vendor/sphere-core/electron/suite/index.cjs');

const linkDir = () => vb.verknuepfungsOrdner();

/** Verknüpfungscode zum Einfügen in die andere App, z. B. «SL1-ZENIT-ABCD-…». */
const linkCode = (target, key) => vb.codeErzeugen(target, key);
const seal = (key, from, to, obj) => vb.versiegeln(key, from, to, obj);
const open = (key, from, to, buf) => vb.oeffnen(key, from, to, buf);

/** Harmloser Rückverweis auf eine Aufgabe (Link v2; ältere Planwerk-Versionen lesen ihn ebenfalls). */
function taskLink(projectId, taskId) {
  try {
    return vb.linkBauen('planwerk', 'oeffnen', { aufgabe: taskId, projekt: projectId });
  } catch {
    return null; // ungültige Kennung – dann ohne Link
  }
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
      const url = taskLink(p.id, t.id);
      if (url) lines.push(fold(`URL:${url}`));
      const cats = (t.labels || []).map((l) => data.labels && data.labels[l] && data.labels[l].name).filter(Boolean);
      if (cats.length) lines.push(fold(`CATEGORIES:${cats.map(icsEscape).join(',')}`));
      lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
      count++;
    }
  }
  lines.push('END:VCALENDAR');
  return { ics: lines.join('\r\n') + '\r\n', count };
}

/** Inhalt des Kanals Planwerk → Zenit (sphere-link v1, Format siehe oben). */
function zenitFeed(ics, now = new Date()) {
  return { v: 1, from: 'planwerk', to: 'zenit', at: now.toISOString(), calendar: { name: 'Planwerk', color: '#e8a530' }, ics };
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
  constructor({ getSettings, saveSettings, getData, onChange = () => {}, dir = null }) {
    this.getSettings = getSettings;
    this.saveSettings = saveSettings;
    this.getData = getData;
    this.onChange = onChange;
    // dir null (Standard): Kanäle am gemeinsamen Ort (%USERPROFILE%\.sphere-interactive) UND – ausser im Store-Paket – am
    // bisherigen (%LOCALAPPDATA%\Sphere Interactive) schreiben, beim Lesen gilt der neuere (Kern, Verbund 1.3). So finden
    // sich Planwerk und Apps mit älterem Kern bzw. ohne Kern (Orbit) weiter. Nur Tests geben einen eigenen Ordner an.
    this.dir = dir;
    this.ordner = dir || linkDir(); // Anzeige und «Ordner öffnen»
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

  file(from, to) { return vb.kanalDatei(this.ordner, from, to); }

  enable(kind, opts = {}) {
    const s = this.settings();
    if (!['zenit', 'orbit', 'mail'].includes(kind)) throw new Error('Unbekannte Verknüpfung');
    const cur = s[kind];
    const next = { ...cur, ...opts, enabled: true };
    if (kind !== 'mail' && !next.key) { next.key = vb.neuerSchluessel().toString('base64'); next.createdAt = Date.now(); }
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
    if (kind !== 'mail') vb.kanalEntfernen({ ordner: this.dir, von: 'planwerk', an: kind });
    return this.status();
  }

  /** Neuer Schlüssel – der alte Code funktioniert danach nicht mehr. */
  renew(kind) {
    const s = this.settings();
    if (!s[kind] || kind === 'mail') throw new Error('Unbekannte Verknüpfung');
    s[kind] = { ...s[kind], key: vb.neuerSchluessel().toString('base64'), createdAt: Date.now() };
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
        vb.kanalSchreiben({
          ordner: this.dir, von: 'planwerk', an: 'zenit', schluessel: Buffer.from(s.zenit.key, 'base64'),
          inhalt: zenitFeed(ics),
        });
        this.lastWrite.zenit = { at: Date.now(), count };
      }
      if (s.orbit.enabled && s.orbit.key) {
        const feed = buildOrbitFeed(data);
        vb.kanalSchreiben({
          ordner: this.dir, von: 'planwerk', an: 'orbit', schluessel: Buffer.from(s.orbit.key, 'base64'),
          inhalt: { v: 1, from: 'planwerk', to: 'orbit', at: new Date().toISOString(), ...feed },
        });
        this.lastWrite.orbit = { at: Date.now(), count: feed.tasks.length };
      }
      this.lastError = null;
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
      const r = vb.kanalLesen({ ordner: this.dir, von: kind, an: 'planwerk', schluessel: Buffer.from(s[kind].key, 'base64'), maxBytes: 4 * 1024 * 1024 });
      return r.ok && r.inhalt && typeof r.inhalt === 'object' && !Array.isArray(r.inhalt) ? r.inhalt : null;
    };
    const z = read('zenit');
    const o = read('orbit');
    const before = JSON.stringify(this.orbitTimes);
    const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
    this.replies = {
      zenit: z ? { at: text(z.at, 40), version: text(z.version, 20) } : null,
      orbit: o ? { at: text(o.at, 40), version: text(o.version, 20), capabilities: Array.isArray(o.capabilities) ? o.capabilities.filter((c) => typeof c === 'string').slice(0, 20) : [] } : null,
    };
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
      dir: this.ordner,
      zenit: { enabled: s.zenit.enabled, onlyMine: !!s.zenit.onlyMine, createdAt: s.zenit.createdAt || null, lastWrite: this.lastWrite.zenit || null, reply: this.replies ? this.replies.zenit : null },
      orbit: { enabled: s.orbit.enabled, createdAt: s.orbit.createdAt || null, lastWrite: this.lastWrite.orbit || null, reply: this.replies ? this.replies.orbit : null },
      mail: { enabled: s.mail.enabled },
      error: this.lastError || null,
    };
  }

  close() { clearInterval(this.poll); clearTimeout(this.timer); }
}

module.exports = { Integrations, buildIcs, buildOrbitFeed, zenitFeed, taskLink, linkCode, seal, open, linkDir };
