// Hilfsfunktionen für die Oberfläche (Datum, Farben, Schnell-Erfassung …)

export const COLORS = {
  gold: '#e8a530', rot: '#e5484d', orange: '#f2711c', gelb: '#d9b23a', gruen: '#30a46c',
  tuerkis: '#12a594', blau: '#3e7bfa', lila: '#8e4ec6', rosa: '#d6409f', grau: '#8b8d98',
};
export const COLOR_NAMES = {
  gold: 'Gold', rot: 'Rot', orange: 'Orange', gelb: 'Gelb', gruen: 'Grün',
  tuerkis: 'Türkis', blau: 'Blau', lila: 'Lila', rosa: 'Rosa', grau: 'Grau',
};
export const BACKGROUNDS = {
  sphere: 'Sphäre', gold: 'Gold', nacht: 'Nacht', ozean: 'Ozean', wald: 'Wald',
  glut: 'Glut', violett: 'Violett', graphit: 'Graphit', rose: 'Rosé', eis: 'Eis',
};
// Prioritätsfarben je Thema (styles.css: --prio-1…3), als Text mindestens 4.5:1
export const PRIORITY = {
  1: { label: 'Priorität 1', short: 'P1', color: 'var(--prio-1)' },
  2: { label: 'Priorität 2', short: 'P2', color: 'var(--prio-2)' },
  3: { label: 'Priorität 3', short: 'P3', color: 'var(--prio-3)' },
  4: { label: 'Priorität 4', short: 'P4', color: 'var(--muted)' },
};

// Taste in der geöffneten App-Leiste (Sphere-Apps, Alt+A)? Die gehört der Leiste – Planwerk reagiert dann nicht
// (sonst öffnet z. B. «q» beim Durchblättern der Apps die Schnell-Erfassung, Esc schlösse den Dialog darunter).
export const inAppLeiste = (e) => !!(e && e.target && typeof e.target.closest === 'function' && e.target.closest('.sal-feld'));

// Schrift auf einer Farbfläche (Avatar, Label): Weiss oder fast Schwarz – je nachdem, was besser lesbar ist
const INK_DARK = '#120d07';
function luminance(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
export function inkOn(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) return '#fff';
  const l = luminance(color);
  const white = 1.05 / (l + 0.05);
  const dark = (l + 0.05) / (luminance(INK_DARK) + 0.05);
  return white >= dark ? '#fff' : INK_DARK;
}
export const REPEAT_LABELS = {
  daily: 'Täglich', weekdays: 'Werktags', weekly: 'Wöchentlich', monthly: 'Monatlich', yearly: 'Jährlich',
};
export const ROLE_LABELS = { owner: 'Host', editor: 'Mitglied', viewer: 'Leser' };

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const WD_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

const pad = (n) => String(n).padStart(2, '0');
export const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => toDateStr(new Date());
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
export function diffDays(a, b) {
  return Math.round((parseDate(a) - parseDate(b)) / 86400000);
}
export function formatDue(due, time) {
  if (!due) return '';
  const diff = diffDays(due, todayStr());
  let label;
  if (diff === 0) label = 'Heute';
  else if (diff === 1) label = 'Morgen';
  else if (diff === -1) label = 'Gestern';
  else if (diff > 1 && diff < 7) label = WEEKDAYS[parseDate(due).getDay()];
  else {
    const d = parseDate(due);
    label = `${d.getDate()}. ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
  }
  return time ? `${label} ${time}` : label;
}
export function formatDayHeader(s) {
  const d = parseDate(s);
  const diff = diffDays(s, todayStr());
  const base = `${d.getDate()}. ${MONTHS[d.getMonth()]} · ${WEEKDAYS[d.getDay()]}`;
  if (diff === 0) return `${base} · Heute`;
  if (diff === 1) return `${base} · Morgen`;
  return base;
}
export function weekdayShort(s) { return WD_SHORT[parseDate(s).getDay()]; }
export function dueClass(due, done) {
  if (!due) return '';
  if (done) return 'done';
  const diff = diffDays(due, todayStr());
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff <= 2) return 'soon';
  return 'later';
}
export function relTime(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  const d = new Date(ts);
  const days = diffDays(todayStr(), toDateStr(d));
  if (days === 1) return `gestern ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getDate()}. ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
export function dateTime(ts) {
  const d = new Date(ts);
  return `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function initials(name = '?') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

// ----------------------------------------------------------- Ansicht ----
export function applyDelta(view, d) {
  if (!view) return view;
  const next = { ...view };
  for (const k of ['projects', 'notebooks', 'notes']) {
    if (!d[k]) continue;
    next[k] = { ...view[k] };
    for (const [id, v] of Object.entries(d[k])) {
      if (v === null) delete next[k][id];
      else next[k][id] = v;
    }
  }
  if (d.labels) next.labels = d.labels;
  if (d.members) next.members = d.members;
  if (d.workspace) next.workspace = d.workspace;
  if (d.me) next.me = d.me;
  return next;
}

export function sortedProjects(view) {
  return Object.values(view.projects)
    .filter((p) => !p.inbox)
    .sort((a, b) => (b.favorite - a.favorite) || a.title.localeCompare(b.title, 'de'));
}
export function inboxOf(view) {
  return Object.values(view.projects).find((p) => p.inbox) || null;
}

export function* iterTasks(view) {
  for (const p of Object.values(view.projects)) {
    if (p.archived) continue;
    for (const s of p.sections) {
      for (const tid of s.taskIds) {
        const t = p.tasks[tid];
        if (t) yield { task: t, project: p, section: s };
      }
    }
  }
}

export function memberMap(view) {
  const m = {};
  for (const x of view.members || []) m[x.id] = x;
  return m;
}

// ------------------------------------------------- Schnell-Erfassung ----
const WD_MAP = { sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, so: 0, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6 };
const WD_RE = 'montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag';
const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '');

/**
 * Erkennt in einem Satz Datum, Uhrzeit, Priorität, Projekt, Labels und
 * Wiederholung – wie bei Todoist. Beispiel:
 * «Offerte senden morgen 14:00 p1 #Kunden @Wichtig»
 */
export function parseQuickAdd(text, { projects = [], labels = [] } = {}) {
  let s = ` ${text} `;
  const out = { due: null, time: null, priority: null, projectId: null, labelIds: [], repeat: null, tokens: [] };
  const today = todayStr();
  const take = (re, fn) => {
    const m = s.match(re);
    if (m) {
      const ok = fn(m);
      if (ok !== false) s = s.replace(m[0], ' ');
    }
  };
  const weekly = (name) => {
    const target = WD_MAP[name.toLowerCase()];
    const delta = (target - parseDate(today).getDay() + 7) % 7;
    out.repeat = 'weekly';
    out.due = addDays(today, delta);
    out.tokens.push({ type: 'repeat', label: `Jeden ${WEEKDAYS[target]}` });
  };
  // «jeden Montag» / «montags» → wöchentlich, ab dem nächsten Montag (heute, falls heute Montag ist)
  take(new RegExp(`\\s(?:jeden|jede|alle)\\s(${WD_RE})e?\\s`, 'i'), (m) => weekly(m[1]));
  take(new RegExp(`\\s(${WD_RE})s\\s`, 'i'), (m) => weekly(m[1]));
  take(/\s(jeden tag|täglich|taeglich)\s/i, () => { out.repeat = 'daily'; out.due ||= today; out.tokens.push({ type: 'repeat', label: 'Täglich' }); });
  take(/\s(werktags|jeden werktag)\s/i, () => { out.repeat = 'weekdays'; out.due ||= today; out.tokens.push({ type: 'repeat', label: 'Werktags' }); });
  take(/\s(jede woche|wöchentlich|woechentlich)\s/i, () => { out.repeat = 'weekly'; out.due ||= today; out.tokens.push({ type: 'repeat', label: 'Wöchentlich' }); });
  take(/\s(jeden monat|monatlich)\s/i, () => { out.repeat = 'monthly'; out.due ||= today; out.tokens.push({ type: 'repeat', label: 'Monatlich' }); });
  take(/\s(jedes jahr|jährlich|jaehrlich)\s/i, () => { out.repeat = 'yearly'; out.due ||= today; out.tokens.push({ type: 'repeat', label: 'Jährlich' }); });

  const setDue = (d) => { out.due = d; };
  take(/\s(übermorgen|uebermorgen)\s/i, () => setDue(addDays(today, 2)));
  take(/\s(heute)\s/i, () => setDue(today));
  take(/\s(morgen)\s/i, () => setDue(addDays(today, 1)));
  take(/\s(nächste woche|naechste woche)\s/i, () => {
    const d = parseDate(today);
    const delta = ((8 - d.getDay()) % 7) || 7;
    setDue(addDays(today, delta));
  });
  take(/\sin (\d{1,3}) (tagen|tag)\s/i, (m) => setDue(addDays(today, Number(m[1]))));
  take(/\sin (\d{1,2}) (wochen|woche)\s/i, (m) => setDue(addDays(today, Number(m[1]) * 7)));
  take(/\s(?:am |nächsten |naechsten )?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\s/i, (m) => {
    const target = WD_MAP[m[1].toLowerCase()];
    const d = parseDate(today);
    const delta = ((target - d.getDay() + 7) % 7) || 7;
    setDue(addDays(today, delta));
  });
  take(/\s(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?=\s)/, (m) => {
    const now = new Date();
    let y = m[3] ? Number(m[3]) : now.getFullYear();
    if (y < 100) y += 2000;
    const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
    if (d.getDate() !== Number(m[1])) return false;
    if (!m[3] && toDateStr(d) < today) d.setFullYear(y + 1);
    setDue(toDateStr(d));
  });
  // Uhrzeit: «14:00» immer; mit Punkt nur «um 14.30» oder «14.30 Uhr» – «3.50 CHF» bleibt ein Betrag.
  take(/\s(?:um )?([01]?\d|2[0-3]):([0-5]\d)(?: uhr)?(?=\s)/i, (m) => {
    out.time = `${pad(Number(m[1]))}:${m[2]}`;
    out.due ||= today;
  });
  take(/\s(?:um ([01]?\d|2[0-3])\.([0-5]\d)(?: uhr)?|([01]?\d|2[0-3])\.([0-5]\d) uhr)(?=\s)/i, (m) => {
    out.time = `${pad(Number(m[1] || m[3]))}:${m[2] || m[4]}`;
    out.due ||= today;
  });
  take(/\s(?:um )?([01]?\d|2[0-3]) uhr(?=\s)/i, (m) => {
    out.time = `${pad(Number(m[1]))}:00`;
    out.due ||= today;
  });
  if (out.due) out.tokens.push({ type: 'due', label: formatDue(out.due, out.time) });
  take(/\s!?p([1-4])(?=\s)/i, (m) => { out.priority = Number(m[1]); out.tokens.push({ type: 'priority', label: `P${m[1]}` }); });
  take(/\s#(\S+)/, (m) => {
    const q = norm(m[1]);
    const p = projects.find((x) => norm(x.title) === q) || projects.find((x) => norm(x.title).startsWith(q));
    if (!p) return false;
    out.projectId = p.id;
    out.tokens.push({ type: 'project', label: p.title });
  });
  for (let i = 0; i < 5; i++) {
    take(/\s@(\S+)/, (m) => {
      const q = norm(m[1]);
      const l = labels.find((x) => norm(x.name) === q) || labels.find((x) => norm(x.name).startsWith(q));
      if (!l) return false;
      if (!out.labelIds.includes(l.id)) out.labelIds.push(l.id);
      out.tokens.push({ type: 'label', label: l.name, color: l.color });
    });
  }
  out.title = s.replace(/\s+/g, ' ').trim();
  return out;
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatMinutes(min) {
  if (!min) return '0 min';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}:${pad(m)} h` : `${m} min`;
}

export const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp)$/;
export const blobUrl = (wsId, id) => `app://planwerk/blob/${encodeURIComponent(wsId)}/${id}`;

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Datei konnte nicht gelesen werden'));
    r.readAsDataURL(file);
  });
}

export function cls(...xs) { return xs.filter(Boolean).join(' '); }
