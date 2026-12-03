'use strict';
/**
 * Planwerk – Datenmodell & Operationen.
 *
 * Die einzige Stelle, an der Daten verändert werden. Jede Änderung – egal ob
 * vom eigenen Fenster oder von einem verbundenen Gerät – läuft als
 * "Operation" durch apply(): Sie wird streng geprüft (Typen, Längen, Rechte),
 * erst danach angewendet. Ungültige oder unberechtigte Operationen werden
 * abgelehnt, ohne dass sich etwas ändert.
 */
const crypto = require('crypto');
const { BUILTIN, resolveChecklist } = require('./templates');

const COLORS = ['gold', 'rot', 'orange', 'gelb', 'gruen', 'tuerkis', 'blau', 'lila', 'rosa', 'grau'];
const BACKGROUNDS = ['sphere', 'gold', 'nacht', 'ozean', 'wald', 'glut', 'violett', 'graphit', 'rose', 'eis'];
const VIEWS = ['board', 'list'];
const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
const ROLES = ['editor', 'viewer'];

const LIMITS = {
  projects: 500, sections: 100, tasks: 5000, checklist: 200, comments: 500,
  labels: 200, notebooks: 200, notes: 20000, tags: 30, activity: 300,
  title: 300, description: 20000, comment: 5000,
  // Notiztext ohne Bilder (Bilder liegen als eigene verschlüsselte Dateien daneben)
  noteBytes: 2 * 1024 * 1024,
  attachments: 50, attachmentBytes: 100 * 1024 * 1024, trash: 200, trashDays: 30, templates: 100,
};
const BLOB_ID = /^[A-Za-z0-9_-]{20,64}$/;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,80}$/i;

class OpError extends Error {
  constructor(message, code = 'invalid') {
    super(message);
    this.code = code;
  }
}

const newId = (prefix = '') => prefix + crypto.randomBytes(9).toString('base64url');
const now = () => Date.now();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

// ---------------------------------------------------------------- Prüfer ----
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
function id(v, field = 'ID') {
  if (!isId(v)) throw new OpError(`${field} ist ungültig`);
  return v;
}
function str(v, field, max, { min = 0, multiline = false } = {}) {
  if (typeof v !== 'string') throw new OpError(`${field}: Text erwartet`);
  // Steuerzeichen entfernen (ausser Zeilenumbrüche/Tabs bei mehrzeiligen Feldern)
  let s = v.replace(multiline ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, multiline ? '' : ' ');
  s = multiline ? s.replace(/\s+$/, '') : s.trim();
  if (s.length < min) throw new OpError(`${field} darf nicht leer sein`);
  if (s.length > max) throw new OpError(`${field} ist zu lang (max. ${max} Zeichen)`);
  return s;
}
function oneOf(v, list, field) {
  if (!list.includes(v)) throw new OpError(`${field} ist ungültig`);
  return v;
}
function bool(v, field) {
  if (typeof v !== 'boolean') throw new OpError(`${field}: Ja/Nein erwartet`);
  return v;
}
function int(v, min, max, field) {
  if (!Number.isInteger(v) || v < min || v > max) throw new OpError(`${field} ist ungültig`);
  return v;
}
function dateStr(v, field = 'Datum') {
  if (v === null) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new OpError(`${field} ist ungültig`);
  const d = new Date(v + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new OpError(`${field} ist ungültig`);
  return v;
}
function timeStr(v) {
  if (v === null) return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new OpError('Uhrzeit ist ungültig');
  return v;
}
function idList(v, field, max) {
  if (!Array.isArray(v) || v.length > max) throw new OpError(`${field} ist ungültig`);
  return [...new Set(v.map((x) => id(x, field)))];
}
function obj(v, field = 'Daten') {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new OpError(`${field} ungültig`);
  return v;
}
function onlyKeys(o, allowed, field) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new OpError(`${field}: unbekanntes Feld «${k}»`);
}
function access(v) {
  obj(v, 'Freigabe');
  onlyKeys(v, ['mode', 'devices'], 'Freigabe');
  const mode = oneOf(v.mode, ['private', 'all', 'selected'], 'Freigabe');
  const devices = mode === 'selected' ? idList(v.devices || [], 'Geräte', 200) : [];
  return { mode, devices };
}

// --------------------------------------------- Notiz-Inhalt (Rich Text) ----
const NODE_TYPES = new Set(['doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem',
  'taskList', 'taskItem', 'blockquote', 'codeBlock', 'horizontalRule', 'hardBreak', 'image']);
const MARK_TYPES = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'highlight', 'link']);
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function sanitizeDoc(node, depth = 0) {
  if (depth > 60 || !node || typeof node !== 'object') return null;
  if (!NODE_TYPES.has(node.type)) return null;
  const out = { type: node.type };
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || !node.text) return null;
    out.text = node.text.slice(0, 200000);
    if (Array.isArray(node.marks)) {
      const marks = [];
      for (const m of node.marks.slice(0, 10)) {
        if (!m || !MARK_TYPES.has(m.type)) continue;
        if (m.type === 'link') {
          const href = m.attrs && typeof m.attrs.href === 'string' ? m.attrs.href.trim() : '';
          if (!SAFE_LINK.test(href) || href.length > 2000) continue;
          marks.push({ type: 'link', attrs: { href } });
        } else {
          marks.push({ type: m.type });
        }
      }
      if (marks.length) out.marks = marks;
    }
    return out;
  }
  const a = node.attrs && typeof node.attrs === 'object' ? node.attrs : {};
  if (node.type === 'heading') out.attrs = { level: [1, 2, 3].includes(a.level) ? a.level : 2 };
  if (node.type === 'orderedList') out.attrs = { start: Number.isInteger(a.start) && a.start > 0 && a.start < 100000 ? a.start : 1 };
  if (node.type === 'taskItem') out.attrs = { checked: a.checked === true };
  if (node.type === 'codeBlock') out.attrs = { language: typeof a.language === 'string' && /^[a-z0-9+#-]{1,20}$/i.test(a.language) ? a.language : null };
  if (node.type === 'image') {
    // Bilder stehen nie direkt im Text, sondern verweisen auf eine verschlüsselte Datei.
    if (typeof a.blob !== 'string' || !BLOB_ID.test(a.blob)) return null;
    out.attrs = { blob: a.blob, alt: typeof a.alt === 'string' ? a.alt.slice(0, 300) : null };
    return out;
  }
  if (Array.isArray(node.content)) {
    const content = [];
    for (const c of node.content.slice(0, 20000)) {
      const s = sanitizeDoc(c, depth + 1);
      if (s) content.push(s);
    }
    if (content.length) out.content = content;
  }
  return out;
}

function docText(node, acc = []) {
  if (!node) return acc;
  if (node.type === 'text') acc.push(node.text);
  if (Array.isArray(node.content)) {
    for (const c of node.content) docText(c, acc);
    if (['paragraph', 'heading', 'listItem', 'taskItem', 'blockquote', 'codeBlock'].includes(node.type)) acc.push('\n');
  }
  return acc;
}
const plainText = (doc) => docText(doc).join('').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100000);
const EMPTY_DOC = () => ({ type: 'doc', content: [{ type: 'paragraph' }] });

/** Notiz ohne Inhalt (Yjs-Zustand / JSON) – Inhalte laufen über die Echtzeit-Synchronisation. */
function noteView(n) {
  if (!n) return n;
  const { y, doc, ...rest } = n;
  return rest;
}

function cleanFileName(v) {
  // Steuerzeichen für Schreibrichtung entfernen (Tarnung wie «Rechnung[RLO]fdp.exe»)
  const s = str(v, 'Dateiname', 200, { min: 1 }).replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_');
  return s || 'Datei';
}

// ------------------------------------------------------------ Datum -------
function addDays(dateString, n) {
  const d = new Date(dateString + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nextRepeat(due, repeat) {
  const base = due || todayLocal();
  const d = new Date(base + 'T00:00:00Z');
  switch (repeat) {
    case 'daily': return addDays(base, 1);
    case 'weekdays': {
      let n = addDays(base, 1);
      while ([0, 6].includes(new Date(n + 'T00:00:00Z').getUTCDay())) n = addDays(n, 1);
      return n;
    }
    case 'weekly': return addDays(base, 7);
    case 'monthly': {
      const day = d.getUTCDate();
      const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      t.setUTCDate(Math.min(day, last));
      return t.toISOString().slice(0, 10);
    }
    case 'yearly': {
      const t = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), 1));
      const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      t.setUTCDate(Math.min(d.getUTCDate(), last));
      return t.toISOString().slice(0, 10);
    }
    default: return null;
  }
}

// ------------------------------------------------------- Neue Daten -------
function createWorkspaceData(ownerName = 'Ich') {
  const t = now();
  const ownerId = newId('u_');
  const data = {
    schema: 1,
    id: newId('w_'),
    name: 'Mein Arbeitsbereich',
    owner: { id: ownerId, name: ownerName, color: 'gold' },
    labels: {},
    projects: {},
    notebooks: {},
    notes: {},
    devices: {},
    invites: {},
    templates: {},
    blobSalt: crypto.randomBytes(32).toString('base64'),
    blobGc: {},
    settings: { port: 47800, requireApproval: true, hostEnabled: false },
    createdAt: t,
  };
  const L = (name, color) => { const lid = newId('l_'); data.labels[lid] = { id: lid, name, color }; return lid; };
  const lWichtig = L('Wichtig', 'rot');
  L('Idee', 'lila');
  L('Warten', 'gelb');
  const lKunde = L('Kunde', 'blau');

  const ws = new Workspace(data);
  const owner = ws.ownerActor();
  ws.apply({ type: 'project.create', title: 'Eingang', inbox: true }, owner);
  const pr = ws.apply({ type: 'project.create', title: 'Willkommen bei Planwerk', color: 'gold', view: 'board', background: 'sphere', template: 'kanban' }, owner).result;
  const proj = data.projects[pr.id];
  const [s1, s2, s3] = proj.sections.map((s) => s.id);
  const mk = (sectionId, title, extra = {}) => ws.apply({ type: 'task.create', projectId: pr.id, sectionId, title, ...extra }, owner).result.id;
  const tid = mk(s1, 'Karte öffnen und Details ansehen', { priority: 2, labels: [lWichtig] });
  ws.apply({ type: 'task.update', projectId: pr.id, taskId: tid, patch: { description: 'Klicke auf eine Karte, um Beschreibung, Checkliste, Kommentare, Fälligkeit und Labels zu bearbeiten.' } }, owner);
  for (const text of ['Karte per Drag & Drop verschieben', 'Ansicht oben rechts auf «Liste» umstellen', 'Notiz unter «Notizen» erstellen']) {
    ws.apply({ type: 'checklist.add', projectId: pr.id, taskId: tid, text }, owner);
  }
  mk(s1, 'Schnell-Erfassung testen: «Offerte schicken morgen p1 #Willkommen»', { due: todayLocal() });
  mk(s2, 'Host-Modus aktivieren und Team einladen', { priority: 3, labels: [lKunde] });
  mk(s3, 'Planwerk installiert 🎉', { done: true });

  const nb = ws.apply({ type: 'notebook.create', title: 'Persönlich', color: 'gold' }, owner).result.id;
  ws.apply({
    type: 'note.create', notebookId: nb, title: 'Erste Notiz',
    doc: { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Willkommen in deinen Notizen' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Hier schreibst du wie in Evernote: ' }, { type: 'text', text: 'fett', marks: [{ type: 'bold' }] }, { type: 'text', text: ', Listen, Checklisten, Code und Bilder.' }] },
      { type: 'taskList', content: [
        { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Notizbuch anlegen' }] }] },
        { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tags vergeben' }] }] },
      ] },
    ] },
  }, owner);
  ws.apply({ type: 'notebook.create', title: 'Arbeit', color: 'blau' }, owner);
  return data;
}

// --------------------------------------------------------- Workspace ------
class Workspace {
  /**
   * @param {object} data  Persistierte Daten
   * @param {object} hooks onChange(affected) – nach jeder erfolgreichen Änderung
   *                       isOnline(deviceId) – für die Mitgliederliste
   */
  constructor(data, hooks = {}) {
    this.data = data;
    this.onChange = hooks.onChange || (() => {});
    this.isOnline = hooks.isOnline || (() => false);
    // Prüft, ob eine Datei (Bild/Anhang) im verschlüsselten Speicher existiert.
    this.hasBlob = hooks.hasBlob || (() => true);
  }

  ownerActor() {
    const o = this.data.owner;
    return { id: o.id, name: o.name, role: 'owner' };
  }

  deviceActor(deviceId) {
    const d = this.data.devices[deviceId];
    if (!d || d.revoked) return null;
    return { id: d.id, name: d.userName, role: d.role };
  }

  // ------------------------------------------------------- Sichtbarkeit --
  canSeeAccess(acc, actor) {
    if (actor.role === 'owner') return true;
    if (!acc) return false;
    if (acc.mode === 'all') return true;
    if (acc.mode === 'selected') return acc.devices.includes(actor.id);
    return false;
  }
  canSeeProject(p, actor) { return !!p && this.canSeeAccess(p.access, actor); }
  canSeeNotebook(nb, actor) { return !!nb && this.canSeeAccess(nb.access, actor); }
  canSeeNote(n, actor) { return !!n && this.canSeeNotebook(this.data.notebooks[n.notebookId], actor); }

  members() {
    const o = this.data.owner;
    const list = [{ id: o.id, name: o.name, color: o.color, role: 'owner', online: true, device: 'Host' }];
    for (const d of Object.values(this.data.devices)) {
      if (d.revoked) continue;
      list.push({ id: d.id, name: d.userName, color: d.color, role: d.role, online: !!this.isOnline(d.id), device: d.name });
    }
    return list;
  }

  viewFor(actor) {
    const projects = {};
    for (const p of Object.values(this.data.projects)) if (this.canSeeProject(p, actor)) projects[p.id] = p;
    const notebooks = {};
    for (const nb of Object.values(this.data.notebooks)) if (this.canSeeNotebook(nb, actor)) notebooks[nb.id] = nb;
    const notes = {};
    for (const n of Object.values(this.data.notes)) if (notebooks[n.notebookId]) notes[n.id] = noteView(n);
    const me = actor.role === 'owner'
      ? { ...this.data.owner, role: 'owner' }
      : { id: actor.id, name: actor.name, role: actor.role, color: (this.data.devices[actor.id] || {}).color || 'grau' };
    return {
      workspace: { id: this.data.id, name: this.data.name },
      me,
      members: this.members(),
      labels: this.data.labels,
      templates: this.templateList(),
      projects,
      notebooks,
      notes,
    };
  }

  templateList() {
    return Object.values(this.data.templates || {}).map((t) => ({
      id: t.id, title: t.title, color: t.color, view: t.view, createdAt: t.createdAt,
      lists: t.sections.map((s) => s.title).filter(Boolean), tasks: t.sections.reduce((n, s) => n + s.tasks.length, 0),
    }));
  }

  deltaFor(actor, aff) {
    const d = {};
    if (aff.projects && aff.projects.size) {
      d.projects = {};
      for (const pid of aff.projects) {
        const p = this.data.projects[pid];
        d.projects[pid] = this.canSeeProject(p, actor) ? p : null;
      }
    }
    if (aff.notebooks && aff.notebooks.size) {
      d.notebooks = {};
      for (const nid of aff.notebooks) {
        const nb = this.data.notebooks[nid];
        d.notebooks[nid] = this.canSeeNotebook(nb, actor) ? nb : null;
      }
    }
    if (aff.notes && aff.notes.size) {
      d.notes = {};
      for (const nid of aff.notes) {
        const n = this.data.notes[nid];
        d.notes[nid] = this.canSeeNote(n, actor) ? noteView(n) : null;
      }
    }
    if (aff.labels) d.labels = this.data.labels;
    if (aff.templates) d.templates = this.templateList();
    if (aff.members) d.members = this.members();
    if (aff.workspace) d.workspace = { id: this.data.id, name: this.data.name };
    if (aff.me) d.me = actor.role === 'owner' ? { ...this.data.owner, role: 'owner' } : undefined;
    return d;
  }

  static affected() {
    return { projects: new Set(), notebooks: new Set(), notes: new Set(), labels: false, templates: false, members: false, workspace: false, me: false };
  }

  // ----------------------------------------------------------- Helfer ----
  requireWrite(actor) {
    if (actor.role !== 'owner' && actor.role !== 'editor') throw new OpError('Du hast nur Leserechte.', 'forbidden');
  }
  project(pid, actor) {
    const p = this.data.projects[id(pid, 'Projekt')];
    if (!p || !this.canSeeProject(p, actor)) throw new OpError('Projekt nicht gefunden', 'notfound');
    return p;
  }
  task(p, tid) {
    const t = p.tasks[id(tid, 'Aufgabe')];
    if (!t) throw new OpError('Aufgabe nicht gefunden', 'notfound');
    return t;
  }
  section(p, sid) {
    const s = p.sections.find((x) => x.id === id(sid, 'Liste'));
    if (!s) throw new OpError('Liste nicht gefunden', 'notfound');
    return s;
  }
  notebook(nid, actor) {
    const nb = this.data.notebooks[id(nid, 'Notizbuch')];
    if (!nb || !this.canSeeNotebook(nb, actor)) throw new OpError('Notizbuch nicht gefunden', 'notfound');
    return nb;
  }
  note(nid, actor) {
    const n = this.data.notes[id(nid, 'Notiz')];
    if (!n || !this.canSeeNote(n, actor)) throw new OpError('Notiz nicht gefunden', 'notfound');
    return n;
  }
  log(p, actor, text, taskId = null) {
    p.activity.unshift({ id: newId('a_'), at: now(), by: actor.id, byName: actor.name, taskId, text });
    if (p.activity.length > LIMITS.activity) p.activity.length = LIMITS.activity;
  }
  findTaskSection(p, taskId) {
    return p.sections.find((s) => s.taskIds.includes(taskId));
  }
  labelIds(v) {
    const ids = idList(v, 'Labels', 30);
    return ids.filter((l) => this.data.labels[l]);
  }
  memberIds(v) {
    const ids = idList(v, 'Mitglieder', 50);
    const valid = new Set(this.members().map((m) => m.id));
    return ids.filter((m) => valid.has(m));
  }

  // ------------------------------------------------------------ apply ----
  apply(op, actor) {
    obj(op, 'Operation');
    if (typeof op.type !== 'string') throw new OpError('Operation ohne Typ');
    const handler = OPS[op.type];
    if (!handler) throw new OpError(`Unbekannte Operation «${String(op.type).slice(0, 40)}»`);
    // Leser dürfen gar nichts ändern.
    this.requireWrite(actor);
    // Auf einer Kopie arbeiten wäre teuer – stattdessen prüfen die Handler
    // ALLES, bevor sie etwas verändern (validate-then-mutate).
    const aff = Workspace.affected();
    const result = handler.call(this, op, actor, aff) || {};
    this.onChange(aff, actor);
    return { result, affected: aff };
  }

  // ---------------------------------------------- Verwaltung (nur lokal) --
  setOwnerProfile({ name, color }) {
    if (name !== undefined) this.data.owner.name = str(name, 'Name', 60, { min: 1 });
    if (color !== undefined) this.data.owner.color = oneOf(color, COLORS, 'Farbe');
    const aff = Workspace.affected();
    aff.members = true; aff.me = true;
    this.onChange(aff, this.ownerActor());
  }
  setWorkspaceName(name) {
    this.data.name = str(name, 'Name', 80, { min: 1 });
    const aff = Workspace.affected();
    aff.workspace = true;
    this.onChange(aff, this.ownerActor());
  }
  setSettings(patch) {
    obj(patch, 'Einstellungen');
    onlyKeys(patch, ['port', 'requireApproval', 'hostEnabled'], 'Einstellungen');
    const s = this.data.settings;
    if (patch.port !== undefined) s.port = int(patch.port, 1024, 65535, 'Port');
    if (patch.requireApproval !== undefined) s.requireApproval = bool(patch.requireApproval, 'Bestätigung');
    if (patch.hostEnabled !== undefined) s.hostEnabled = bool(patch.hostEnabled, 'Host');
    this.onChange(Workspace.affected(), this.ownerActor());
  }

  createInvite(role = 'editor', ttlMs = 30 * 60 * 1000) {
    oneOf(role, ROLES, 'Rolle');
    this.pruneInvites();
    if (Object.keys(this.data.invites).length >= 20) throw new OpError('Zu viele offene Einladungen');
    const token = crypto.randomBytes(18).toString('base64url');
    const h = sha256(token).toString('hex');
    this.data.invites[h] = { role, createdAt: now(), expiresAt: now() + ttlMs };
    this.onChange(Workspace.affected(), this.ownerActor());
    return { token, role, expiresAt: this.data.invites[h].expiresAt, id: h.slice(0, 12) };
  }
  listInvites() {
    this.pruneInvites();
    return Object.entries(this.data.invites).map(([h, v]) => ({ id: h.slice(0, 12), ...v }));
  }
  revokeInvite(shortId) {
    for (const h of Object.keys(this.data.invites)) if (h.slice(0, 12) === shortId) delete this.data.invites[h];
    this.onChange(Workspace.affected(), this.ownerActor());
  }
  pruneInvites() {
    for (const [h, v] of Object.entries(this.data.invites)) if (v.expiresAt < now()) delete this.data.invites[h];
  }
  /** Prüft und verbraucht einen Einladungscode (einmalig). */
  consumeInvite(token) {
    if (typeof token !== 'string' || token.length < 10 || token.length > 100) return null;
    this.pruneInvites();
    const h = sha256(token).toString('hex');
    const inv = this.data.invites[h];
    if (!inv) return null;
    delete this.data.invites[h];
    this.onChange(Workspace.affected(), this.ownerActor());
    return inv;
  }
  addDevice({ name, userName, role, ip }) {
    if (Object.keys(this.data.devices).length >= 200) throw new OpError('Zu viele Geräte');
    const deviceId = newId('d_');
    const secret = crypto.randomBytes(32).toString('base64url');
    const used = new Set(Object.values(this.data.devices).map((d) => d.color));
    const color = COLORS.find((c) => c !== 'gold' && !used.has(c)) || COLORS[1 + Math.floor(Math.random() * (COLORS.length - 1))];
    this.data.devices[deviceId] = {
      id: deviceId,
      name: str(name || 'Gerät', 'Gerätename', 60, { min: 1 }),
      userName: str(userName || 'Gast', 'Name', 60, { min: 1 }),
      color,
      role: oneOf(role, ROLES, 'Rolle'),
      secretHash: sha256(secret).toString('hex'),
      createdAt: now(),
      lastSeen: now(),
      lastIp: ip || null,
      revoked: false,
    };
    const aff = Workspace.affected();
    aff.members = true;
    this.onChange(aff, this.ownerActor());
    return { deviceId, secret };
  }
  verifyDevice(deviceId, secret) {
    if (!isId(deviceId) || typeof secret !== 'string' || secret.length > 200) return null;
    const d = this.data.devices[deviceId];
    // Immer einen Vergleich durchführen, damit die Laufzeit nichts verrät.
    const expected = Buffer.from(d ? d.secretHash : '0'.repeat(64), 'hex');
    const ok = crypto.timingSafeEqual(expected, sha256(secret));
    if (!d || d.revoked || !ok) return null;
    return d;
  }
  touchDevice(deviceId, ip) {
    const d = this.data.devices[deviceId];
    if (!d) return;
    d.lastSeen = now();
    if (ip) d.lastIp = ip;
    this.onChange(Workspace.affected(), this.ownerActor());
  }
  updateDevice(deviceId, patch) {
    const d = this.data.devices[id(deviceId, 'Gerät')];
    if (!d) throw new OpError('Gerät nicht gefunden', 'notfound');
    obj(patch);
    onlyKeys(patch, ['role', 'userName', 'name'], 'Gerät');
    if (patch.role !== undefined) d.role = oneOf(patch.role, ROLES, 'Rolle');
    if (patch.userName !== undefined) d.userName = str(patch.userName, 'Name', 60, { min: 1 });
    if (patch.name !== undefined) d.name = str(patch.name, 'Gerätename', 60, { min: 1 });
    const aff = Workspace.affected();
    aff.members = true;
    this.onChange(aff, this.ownerActor());
  }
  removeDevice(deviceId) {
    const d = this.data.devices[id(deviceId, 'Gerät')];
    if (!d) return;
    delete this.data.devices[deviceId];
    const aff = Workspace.affected();
    aff.members = true;
    // Freigaben bereinigen
    for (const p of Object.values(this.data.projects)) {
      if (p.access.devices.includes(deviceId)) { p.access.devices = p.access.devices.filter((x) => x !== deviceId); aff.projects.add(p.id); }
    }
    for (const nb of Object.values(this.data.notebooks)) {
      if (nb.access.devices.includes(deviceId)) { nb.access.devices = nb.access.devices.filter((x) => x !== deviceId); aff.notebooks.add(nb.id); }
    }
    this.onChange(aff, this.ownerActor());
  }
  listDevices() {
    return Object.values(this.data.devices).map(({ secretHash, ...rest }) => ({ ...rest, online: !!this.isOnline(rest.id) }));
  }

  /** Neuer Inhalt einer Notiz aus der Echtzeit-Bearbeitung (vom Hauptprozess, nicht von Geräten). */
  setNoteContent(noteId, { y, doc, text }, actor) {
    const n = this.data.notes[noteId];
    if (!n) return false;
    const textChanged = n.text !== text;
    n.y = y;
    n.doc = doc;
    n.text = text;
    n.rev += 1;
    if (actor) {
      n.updatedAt = now();
      n.updatedBy = actor.id;
      n.updatedByName = actor.name;
    }
    const aff = Workspace.affected();
    aff.notes.add(noteId);
    this.onChange(aff, actor || this.ownerActor(), { contentOnly: !textChanged });
    return true;
  }

  /** Aufgabe in den Papierkorb des Projekts legen (ohne Prüfung – Aufrufer prüft). */
  trashTask(p, task, actor) {
    const s = this.findTaskSection(p, task.id);
    const index = s ? s.taskIds.indexOf(task.id) : 0;
    if (s) s.taskIds.splice(index, 1);
    delete p.tasks[task.id];
    p.trash.unshift({ task, sectionId: s ? s.id : null, index, deletedAt: now(), deletedBy: actor.id, deletedByName: actor.name });
    if (p.trash.length > LIMITS.trash) p.trash.length = LIMITS.trash;
  }

  /** Alle Datei-Verweise (Anhänge) – für das Aufräumen nicht mehr benutzter Dateien. */
  attachmentRefs(acc = new Set()) {
    for (const p of Object.values(this.data.projects)) {
      for (const t of Object.values(p.tasks)) for (const a of t.attachments || []) acc.add(a.blob);
      for (const x of p.trash || []) for (const a of x.task.attachments || []) acc.add(a.blob);
    }
    return acc;
  }
}

// =============================================================== OPS =======
const OPS = {
  // ---------------------------------------------------------- Projekte --
  'project.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'title', 'color', 'view', 'background', 'inbox', 'template', 'templateId'], 'Projekt');
    if (Object.keys(this.data.projects).length >= LIMITS.projects) throw new OpError('Maximale Anzahl Projekte erreicht');
    const title = str(op.title, 'Titel', 120, { min: 1 });
    const inbox = op.inbox === true && actor.role === 'owner' && !Object.values(this.data.projects).some((p) => p.inbox);
    // Vorlage: eingebaut (template) oder selbst gespeichert (templateId)
    let tpl = null;
    if (op.templateId !== undefined) {
      tpl = (this.data.templates || {})[id(op.templateId, 'Vorlage')];
      if (!tpl) throw new OpError('Vorlage nicht gefunden', 'notfound');
    } else if (op.template !== undefined) {
      if (typeof op.template !== 'string' || !Object.prototype.hasOwnProperty.call(BUILTIN, op.template)) throw new OpError('Vorlage ist ungültig');
      tpl = BUILTIN[op.template];
    }
    const view = op.view !== undefined ? oneOf(op.view, VIEWS, 'Ansicht') : (tpl && tpl.view) || 'board';
    if (!tpl) tpl = BUILTIN[view === 'board' ? 'kanban' : 'simple'];
    const color = op.color !== undefined ? oneOf(op.color, COLORS, 'Farbe') : (COLORS.includes(tpl.color) ? tpl.color : 'gold');
    const background = op.background !== undefined ? oneOf(op.background, BACKGROUNDS, 'Hintergrund') : (BACKGROUNDS.includes(tpl.background) ? tpl.background : 'sphere');
    const pid = newId('p_');
    const t = now();
    const project = {
      id: pid, title, color, view: inbox ? 'list' : view, background, favorite: false, archived: false, inbox,
      access: actor.role === 'owner' ? { mode: 'private', devices: [] } : { mode: 'selected', devices: [actor.id] },
      createdBy: actor.id, createdAt: t, updatedAt: t,
      sections: [], tasks: {}, activity: [], trash: [],
    };
    const sources = inbox ? [{ title: '', tasks: [] }] : tpl.sections;
    for (const s of sources.slice(0, LIMITS.sections)) {
      const sec = { id: newId('s_'), title: String(s.title || '').slice(0, 120), taskIds: [] };
      for (const src of (s.tasks || []).slice(0, 500)) {
        const task = blankTask(actor, t, {
          title: String(src.title || 'Aufgabe').slice(0, LIMITS.title),
          description: String(src.description || '').slice(0, LIMITS.description),
          priority: [1, 2, 3, 4].includes(src.priority) ? src.priority : 4,
          labels: (src.labels || []).filter((l) => this.data.labels[l]),
        });
        task.checklist = resolveChecklist(src.checklist).slice(0, LIMITS.checklist)
          .map((text) => ({ id: newId('c_'), text: String(text).slice(0, 500), done: false }));
        project.tasks[task.id] = task;
        sec.taskIds.push(task.id);
      }
      project.sections.push(sec);
    }
    if (!project.sections.length) project.sections.push({ id: newId('s_'), title: '', taskIds: [] });
    this.data.projects[pid] = project;
    this.log(project, actor, 'hat das Projekt erstellt');
    aff.projects.add(pid);
    return { id: pid };
  },

  'project.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'patch'], 'Projekt');
    const p = this.project(op.projectId, actor);
    const patch = obj(op.patch, 'Änderung');
    onlyKeys(patch, ['title', 'color', 'view', 'background', 'favorite', 'archived'], 'Projekt');
    const next = {};
    if (patch.title !== undefined) next.title = str(patch.title, 'Titel', 120, { min: 1 });
    if (patch.color !== undefined) next.color = oneOf(patch.color, COLORS, 'Farbe');
    if (patch.view !== undefined) next.view = oneOf(patch.view, VIEWS, 'Ansicht');
    if (patch.background !== undefined) next.background = oneOf(patch.background, BACKGROUNDS, 'Hintergrund');
    if (patch.favorite !== undefined) next.favorite = bool(patch.favorite, 'Favorit');
    if (patch.archived !== undefined) next.archived = bool(patch.archived, 'Archiv');
    if (p.inbox && (next.title !== undefined || next.archived)) throw new OpError('Der Eingang kann nicht umbenannt oder archiviert werden');
    Object.assign(p, next, { updatedAt: now() });
    if (next.title) this.log(p, actor, `hat das Projekt in «${next.title}» umbenannt`);
    if (next.archived !== undefined) this.log(p, actor, next.archived ? 'hat das Projekt archiviert' : 'hat das Projekt wiederhergestellt');
    aff.projects.add(p.id);
  },

  'project.setAccess'(op, actor, aff) {
    if (actor.role !== 'owner') throw new OpError('Nur der Host kann Freigaben ändern', 'forbidden');
    onlyKeys(op, ['type', 'projectId', 'access'], 'Freigabe');
    const p = this.project(op.projectId, actor);
    if (p.inbox) throw new OpError('Der Eingang ist immer privat');
    p.access = access(op.access);
    p.access.devices = p.access.devices.filter((d) => this.data.devices[d]);
    this.log(p, actor, p.access.mode === 'private' ? 'hat die Freigabe entfernt' : 'hat die Freigabe geändert');
    aff.projects.add(p.id);
  },

  'project.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId'], 'Projekt');
    const p = this.project(op.projectId, actor);
    if (p.inbox) throw new OpError('Der Eingang kann nicht gelöscht werden');
    if (actor.role !== 'owner' && p.createdBy !== actor.id) throw new OpError('Nur der Host oder der Ersteller kann das Projekt löschen', 'forbidden');
    delete this.data.projects[p.id];
    aff.projects.add(p.id);
  },

  // ---------------------------------------------------- Listen/Abschnitte --
  'section.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'title', 'index'], 'Liste');
    const p = this.project(op.projectId, actor);
    if (p.sections.length >= LIMITS.sections) throw new OpError('Maximale Anzahl Listen erreicht');
    const title = str(op.title, 'Titel', 120, { min: 1 });
    const index = op.index === undefined ? p.sections.length : int(op.index, 0, p.sections.length, 'Position');
    const sid = newId('s_');
    p.sections.splice(index, 0, { id: sid, title, taskIds: [] });
    p.updatedAt = now();
    this.log(p, actor, `hat die Liste «${title}» hinzugefügt`);
    aff.projects.add(p.id);
    return { id: sid };
  },

  'section.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'sectionId', 'patch'], 'Liste');
    const p = this.project(op.projectId, actor);
    const s = this.section(p, op.sectionId);
    const patch = obj(op.patch);
    onlyKeys(patch, ['title'], 'Liste');
    if (patch.title !== undefined) s.title = str(patch.title, 'Titel', 120);
    p.updatedAt = now();
    aff.projects.add(p.id);
  },

  'section.move'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'sectionId', 'toIndex'], 'Liste');
    const p = this.project(op.projectId, actor);
    const s = this.section(p, op.sectionId);
    const to = int(op.toIndex, 0, p.sections.length - 1, 'Position');
    p.sections.splice(p.sections.indexOf(s), 1);
    p.sections.splice(to, 0, s);
    p.updatedAt = now();
    aff.projects.add(p.id);
  },

  'section.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'sectionId'], 'Liste');
    const p = this.project(op.projectId, actor);
    const s = this.section(p, op.sectionId);
    if (p.sections.length <= 1) throw new OpError('Die letzte Liste kann nicht gelöscht werden');
    // Karten landen im Papierkorb und lassen sich wiederherstellen.
    for (const tid of [...s.taskIds].reverse()) if (p.tasks[tid]) this.trashTask(p, p.tasks[tid], actor);
    p.sections.splice(p.sections.indexOf(s), 1);
    p.updatedAt = now();
    this.log(p, actor, `hat die Liste «${s.title || 'Ohne Titel'}» gelöscht`);
    aff.projects.add(p.id);
  },

  // ---------------------------------------------------------- Aufgaben --
  'task.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'sectionId', 'title', 'priority', 'due', 'time', 'labels', 'assignees', 'description', 'position', 'done', 'repeat'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const s = op.sectionId === undefined ? p.sections[0] : this.section(p, op.sectionId);
    if (Object.keys(p.tasks).length >= LIMITS.tasks) throw new OpError('Maximale Anzahl Aufgaben erreicht');
    const t = now();
    const task = blankTask(actor, t, {
      title: str(op.title, 'Titel', LIMITS.title, { min: 1 }),
      description: op.description === undefined ? '' : str(op.description, 'Beschreibung', LIMITS.description, { multiline: true }),
      priority: op.priority === undefined ? 4 : int(op.priority, 1, 4, 'Priorität'),
      due: op.due === undefined ? null : dateStr(op.due, 'Fälligkeit'),
      time: op.time === undefined ? null : timeStr(op.time),
      repeat: op.repeat === undefined || op.repeat === null ? null : oneOf(op.repeat, REPEATS, 'Wiederholung'),
      done: op.done === undefined ? false : bool(op.done, 'Erledigt'),
      labels: op.labels === undefined ? [] : this.labelIds(op.labels),
      assignees: op.assignees === undefined ? [] : this.memberIds(op.assignees),
    });
    if (task.done) task.doneAt = t;
    const position = op.position === undefined ? 'bottom' : oneOf(op.position, ['top', 'bottom'], 'Position');
    p.tasks[task.id] = task;
    if (position === 'top') s.taskIds.unshift(task.id); else s.taskIds.push(task.id);
    p.updatedAt = t;
    this.log(p, actor, `hat «${task.title}» hinzugefügt`, task.id);
    aff.projects.add(p.id);
    return { id: task.id };
  },

  'task.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'patch'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const patch = obj(op.patch);
    onlyKeys(patch, ['title', 'description', 'priority', 'due', 'time', 'repeat', 'done', 'labels', 'assignees', 'cover', 'coverImage'], 'Aufgabe');
    const next = {};
    if (patch.title !== undefined) next.title = str(patch.title, 'Titel', LIMITS.title, { min: 1 });
    if (patch.description !== undefined) next.description = str(patch.description, 'Beschreibung', LIMITS.description, { multiline: true });
    if (patch.priority !== undefined) next.priority = int(patch.priority, 1, 4, 'Priorität');
    if (patch.due !== undefined) next.due = dateStr(patch.due, 'Fälligkeit');
    if (patch.time !== undefined) next.time = timeStr(patch.time);
    if (patch.repeat !== undefined) next.repeat = patch.repeat === null ? null : oneOf(patch.repeat, REPEATS, 'Wiederholung');
    if (patch.done !== undefined) next.done = bool(patch.done, 'Erledigt');
    if (patch.labels !== undefined) next.labels = this.labelIds(patch.labels);
    if (patch.assignees !== undefined) next.assignees = this.memberIds(patch.assignees);
    if (patch.cover !== undefined) next.cover = patch.cover === null ? null : oneOf(patch.cover, COLORS, 'Farbe');
    if (patch.coverImage !== undefined) {
      if (patch.coverImage === null) next.coverImage = null;
      else {
        const a = task.attachments.find((x) => x.id === id(patch.coverImage, 'Anhang'));
        if (!a || !/^image\/(png|jpeg|gif|webp)$/.test(a.mime)) throw new OpError('Nur Bilder können Titelbild sein');
        next.coverImage = a.id;
      }
    }

    // Wiederkehrende Aufgabe: Erledigen schiebt das Datum weiter.
    const repeat = next.repeat !== undefined ? next.repeat : task.repeat;
    if (next.done === true && !task.done && repeat) {
      const from = next.due !== undefined ? next.due : task.due;
      next.due = nextRepeat(from, repeat);
      next.done = false;
      this.log(p, actor, `hat «${task.title}» erledigt – nächstes Mal am ${next.due.split('-').reverse().join('.')}`, task.id);
    } else if (next.done !== undefined && next.done !== task.done) {
      next.doneAt = next.done ? now() : null;
      this.log(p, actor, next.done ? `hat «${task.title}» erledigt` : `hat «${task.title}» wieder geöffnet`, task.id);
    }
    if (next.title && next.title !== task.title) this.log(p, actor, `hat «${task.title}» in «${next.title}» umbenannt`, task.id);
    if (next.due !== undefined && next.due !== task.due && !(next.done === false && repeat)) {
      this.log(p, actor, next.due ? `hat das Fälligkeitsdatum von «${task.title}» auf ${next.due.split('-').reverse().join('.')} gesetzt` : `hat das Fälligkeitsdatum von «${task.title}» entfernt`, task.id);
    }
    Object.assign(task, next, { updatedAt: now() });
    p.updatedAt = now();
    aff.projects.add(p.id);
  },

  'task.move'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'toProjectId', 'toSectionId', 'toIndex'], 'Verschieben');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const target = op.toProjectId === undefined || op.toProjectId === p.id ? p : this.project(op.toProjectId, actor);
    const toSection = op.toSectionId === undefined ? target.sections[0] : this.section(target, op.toSectionId);
    const from = this.findTaskSection(p, task.id);
    if (target !== p && Object.keys(target.tasks).length >= LIMITS.tasks) throw new OpError('Zielprojekt ist voll');
    // erst prüfen …
    const maxIndex = toSection.taskIds.length - (from === toSection ? 1 : 0);
    const toIndex = op.toIndex === undefined ? maxIndex : int(op.toIndex, 0, Math.max(0, maxIndex), 'Position');
    // … dann ändern
    if (from) from.taskIds.splice(from.taskIds.indexOf(task.id), 1);
    toSection.taskIds.splice(toIndex, 0, task.id);
    if (target !== p) {
      delete p.tasks[task.id];
      target.tasks[task.id] = task;
      task.assignees = task.assignees.filter((m) => m === this.data.owner.id || this.canSeeAccess(target.access, { id: m, role: 'editor' }));
      this.log(p, actor, `hat «${task.title}» nach «${target.title}» verschoben`, task.id);
      this.log(target, actor, `hat «${task.title}» aus «${p.title}» hierher verschoben`, task.id);
      target.updatedAt = now();
      aff.projects.add(target.id);
    } else if (from !== toSection) {
      this.log(p, actor, `hat «${task.title}» von «${from ? from.title || 'Aufgaben' : '?'}» nach «${toSection.title || 'Aufgaben'}» verschoben`, task.id);
    }
    task.updatedAt = now();
    p.updatedAt = now();
    aff.projects.add(p.id);
  },

  'task.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    this.trashTask(p, task, actor);
    p.updatedAt = now();
    this.log(p, actor, `hat «${task.title}» gelöscht`, task.id);
    aff.projects.add(p.id);
  },

  'task.restore'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const idx = p.trash.findIndex((x) => x.task.id === id(op.taskId, 'Aufgabe'));
    if (idx < 0) throw new OpError('Aufgabe nicht im Papierkorb', 'notfound');
    if (Object.keys(p.tasks).length >= LIMITS.tasks) throw new OpError('Maximale Anzahl Aufgaben erreicht');
    const [entry] = p.trash.splice(idx, 1);
    const s = p.sections.find((x) => x.id === entry.sectionId) || p.sections[0];
    const task = entry.task;
    // Zugeteilte Personen, die keinen Zugriff mehr haben, entfernen
    const members = new Set(this.members().map((m) => m.id));
    task.assignees = (task.assignees || []).filter((m) => members.has(m));
    task.labels = (task.labels || []).filter((l) => this.data.labels[l]);
    p.tasks[task.id] = task;
    s.taskIds.splice(Math.min(entry.index, s.taskIds.length), 0, task.id);
    task.updatedAt = now();
    p.updatedAt = now();
    this.log(p, actor, `hat «${task.title}» wiederhergestellt`, task.id);
    aff.projects.add(p.id);
    return { id: task.id };
  },

  'task.purge'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const idx = p.trash.findIndex((x) => x.task.id === id(op.taskId, 'Aufgabe'));
    if (idx < 0) throw new OpError('Aufgabe nicht im Papierkorb', 'notfound');
    p.trash.splice(idx, 1);
    aff.projects.add(p.id);
  },

  'trash.empty'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId'], 'Papierkorb');
    const p = this.project(op.projectId, actor);
    if (actor.role !== 'owner' && p.createdBy !== actor.id) throw new OpError('Nur der Host oder der Ersteller kann den Papierkorb leeren', 'forbidden');
    p.trash = [];
    aff.projects.add(p.id);
  },

  'task.duplicate'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId'], 'Aufgabe');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    if (Object.keys(p.tasks).length >= LIMITS.tasks) throw new OpError('Maximale Anzahl Aufgaben erreicht');
    const s = this.findTaskSection(p, task.id) || p.sections[0];
    const t = now();
    const copy = {
      ...JSON.parse(JSON.stringify(task)),
      id: newId('t_'), title: (task.title + ' (Kopie)').slice(0, LIMITS.title), comments: [],
      done: false, doneAt: null, createdAt: t, createdBy: actor.id, updatedAt: t,
    };
    copy.checklist = copy.checklist.map((c) => ({ ...c, id: newId('c_'), done: false }));
    const attIds = new Map();
    copy.attachments = (copy.attachments || []).map((a) => { const nid = newId('f_'); attIds.set(a.id, nid); return { ...a, id: nid }; });
    copy.coverImage = copy.coverImage ? attIds.get(copy.coverImage) || null : null;
    p.tasks[copy.id] = copy;
    s.taskIds.splice(s.taskIds.indexOf(task.id) + 1, 0, copy.id);
    this.log(p, actor, `hat «${task.title}» dupliziert`, copy.id);
    aff.projects.add(p.id);
    return { id: copy.id };
  },

  // --------------------------------------------------------- Checkliste --
  'checklist.add'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'text'], 'Checkliste');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    if (task.checklist.length >= LIMITS.checklist) throw new OpError('Checkliste ist voll');
    const item = { id: newId('c_'), text: str(op.text, 'Eintrag', 500, { min: 1 }), done: false };
    task.checklist.push(item);
    task.updatedAt = now();
    aff.projects.add(p.id);
    return { id: item.id };
  },
  'checklist.addMany'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'items', 'template'], 'Checkliste');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    let items;
    if (op.template !== undefined) {
      if (typeof op.template !== 'string') throw new OpError('Vorlage ist ungültig');
      items = resolveChecklist(op.template);
      if (!items.length) throw new OpError('Vorlage nicht gefunden', 'notfound');
    } else {
      if (!Array.isArray(op.items) || op.items.length > LIMITS.checklist) throw new OpError('Einträge ungültig');
      items = op.items.map((x) => str(x, 'Eintrag', 500, { min: 1 }));
    }
    if (task.checklist.length + items.length > LIMITS.checklist) throw new OpError('Checkliste ist voll');
    for (const text of items) task.checklist.push({ id: newId('c_'), text: String(text).slice(0, 500), done: false });
    task.updatedAt = now();
    aff.projects.add(p.id);
    return { count: items.length };
  },
  'checklist.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'itemId', 'patch'], 'Checkliste');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const item = task.checklist.find((c) => c.id === id(op.itemId));
    if (!item) throw new OpError('Eintrag nicht gefunden', 'notfound');
    const patch = obj(op.patch);
    onlyKeys(patch, ['text', 'done'], 'Checkliste');
    const next = {};
    if (patch.text !== undefined) next.text = str(patch.text, 'Eintrag', 500, { min: 1 });
    if (patch.done !== undefined) next.done = bool(patch.done, 'Erledigt');
    Object.assign(item, next);
    task.updatedAt = now();
    aff.projects.add(p.id);
  },
  'checklist.remove'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'itemId'], 'Checkliste');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const idx = task.checklist.findIndex((c) => c.id === id(op.itemId));
    if (idx < 0) throw new OpError('Eintrag nicht gefunden', 'notfound');
    task.checklist.splice(idx, 1);
    task.updatedAt = now();
    aff.projects.add(p.id);
  },

  // --------------------------------------------------------- Kommentare --
  'comment.add'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'text'], 'Kommentar');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    if (task.comments.length >= LIMITS.comments) throw new OpError('Zu viele Kommentare');
    const c = { id: newId('k_'), by: actor.id, byName: actor.name, at: now(), text: str(op.text, 'Kommentar', LIMITS.comment, { min: 1, multiline: true }) };
    task.comments.push(c);
    task.updatedAt = now();
    this.log(p, actor, `hat «${task.title}» kommentiert`, task.id);
    aff.projects.add(p.id);
    return { id: c.id };
  },
  'comment.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'commentId'], 'Kommentar');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const idx = task.comments.findIndex((c) => c.id === id(op.commentId));
    if (idx < 0) throw new OpError('Kommentar nicht gefunden', 'notfound');
    if (actor.role !== 'owner' && task.comments[idx].by !== actor.id) throw new OpError('Nur eigene Kommentare können gelöscht werden', 'forbidden');
    task.comments.splice(idx, 1);
    aff.projects.add(p.id);
  },

  // ------------------------------------------------------------ Anhänge --
  'attachment.add'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'blob', 'name', 'size', 'mime'], 'Anhang');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    if (task.attachments.length >= LIMITS.attachments) throw new OpError(`Maximal ${LIMITS.attachments} Anhänge pro Karte`);
    if (typeof op.blob !== 'string' || !BLOB_ID.test(op.blob)) throw new OpError('Datei ist ungültig');
    if (!this.hasBlob(op.blob)) throw new OpError('Datei wurde nicht gefunden – bitte erneut hochladen', 'notfound');
    const a = {
      id: newId('f_'),
      blob: op.blob,
      name: cleanFileName(op.name),
      size: int(op.size, 0, LIMITS.attachmentBytes, 'Grösse'),
      mime: typeof op.mime === 'string' && MIME_RE.test(op.mime) ? op.mime.toLowerCase() : 'application/octet-stream',
      addedAt: now(), addedBy: actor.id, addedByName: actor.name,
    };
    task.attachments.push(a);
    if (!task.coverImage && /^image\/(png|jpeg|gif|webp)$/.test(a.mime) && task.attachments.filter((x) => x.mime.startsWith('image/')).length === 1) {
      task.coverImage = a.id;
    }
    task.updatedAt = now();
    this.log(p, actor, `hat «${a.name}» an «${task.title}» angehängt`, task.id);
    aff.projects.add(p.id);
    return { id: a.id };
  },
  'attachment.rename'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'attachmentId', 'name'], 'Anhang');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const a = task.attachments.find((x) => x.id === id(op.attachmentId, 'Anhang'));
    if (!a) throw new OpError('Anhang nicht gefunden', 'notfound');
    a.name = cleanFileName(op.name);
    task.updatedAt = now();
    aff.projects.add(p.id);
  },
  'attachment.remove'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'taskId', 'attachmentId'], 'Anhang');
    const p = this.project(op.projectId, actor);
    const task = this.task(p, op.taskId);
    const idx = task.attachments.findIndex((x) => x.id === id(op.attachmentId, 'Anhang'));
    if (idx < 0) throw new OpError('Anhang nicht gefunden', 'notfound');
    const [a] = task.attachments.splice(idx, 1);
    if (task.coverImage === a.id) task.coverImage = null;
    task.updatedAt = now();
    this.log(p, actor, `hat «${a.name}» von «${task.title}» entfernt`, task.id);
    aff.projects.add(p.id);
  },

  // ----------------------------------------------------------- Vorlagen --
  'template.save'(op, actor, aff) {
    onlyKeys(op, ['type', 'projectId', 'title'], 'Vorlage');
    const p = this.project(op.projectId, actor);
    this.data.templates ||= {};
    if (Object.keys(this.data.templates).length >= LIMITS.templates) throw new OpError('Maximale Anzahl Vorlagen erreicht');
    const tid = newId('v_');
    this.data.templates[tid] = {
      id: tid,
      title: str(op.title, 'Name', 120, { min: 1 }),
      color: p.color, view: p.view, background: p.background,
      sections: p.sections.map((s) => ({
        title: s.title,
        tasks: s.taskIds.map((x) => p.tasks[x]).filter(Boolean).map((t) => ({
          title: t.title, description: t.description, priority: t.priority, labels: [...t.labels],
          checklist: t.checklist.map((c) => c.text),
        })),
      })),
      createdAt: now(), createdBy: actor.id,
    };
    aff.templates = true;
    return { id: tid };
  },
  'template.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'templateId'], 'Vorlage');
    const t = (this.data.templates || {})[id(op.templateId, 'Vorlage')];
    if (!t) throw new OpError('Vorlage nicht gefunden', 'notfound');
    if (actor.role !== 'owner' && t.createdBy !== actor.id) throw new OpError('Nur der Host oder der Ersteller kann die Vorlage löschen', 'forbidden');
    delete this.data.templates[t.id];
    aff.templates = true;
  },

  // ------------------------------------------------------------- Labels --
  'label.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'name', 'color'], 'Label');
    if (Object.keys(this.data.labels).length >= LIMITS.labels) throw new OpError('Maximale Anzahl Labels erreicht');
    const lid = newId('l_');
    this.data.labels[lid] = { id: lid, name: str(op.name, 'Name', 40, { min: 1 }), color: oneOf(op.color, COLORS, 'Farbe') };
    aff.labels = true;
    return { id: lid };
  },
  'label.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'labelId', 'patch'], 'Label');
    const l = this.data.labels[id(op.labelId)];
    if (!l) throw new OpError('Label nicht gefunden', 'notfound');
    const patch = obj(op.patch);
    onlyKeys(patch, ['name', 'color'], 'Label');
    const next = {};
    if (patch.name !== undefined) next.name = str(patch.name, 'Name', 40, { min: 1 });
    if (patch.color !== undefined) next.color = oneOf(patch.color, COLORS, 'Farbe');
    Object.assign(l, next);
    aff.labels = true;
  },
  'label.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'labelId'], 'Label');
    if (actor.role !== 'owner') throw new OpError('Nur der Host kann Labels löschen', 'forbidden');
    const lid = id(op.labelId);
    if (!this.data.labels[lid]) throw new OpError('Label nicht gefunden', 'notfound');
    delete this.data.labels[lid];
    for (const p of Object.values(this.data.projects)) {
      let touched = false;
      for (const t of Object.values(p.tasks)) {
        if (t.labels.includes(lid)) { t.labels = t.labels.filter((x) => x !== lid); touched = true; }
      }
      if (touched) aff.projects.add(p.id);
    }
    aff.labels = true;
  },

  // -------------------------------------------------------- Notizbücher --
  'notebook.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'title', 'color'], 'Notizbuch');
    if (Object.keys(this.data.notebooks).length >= LIMITS.notebooks) throw new OpError('Maximale Anzahl Notizbücher erreicht');
    const nid = newId('b_');
    this.data.notebooks[nid] = {
      id: nid,
      title: str(op.title, 'Titel', 120, { min: 1 }),
      color: op.color === undefined ? 'gold' : oneOf(op.color, COLORS, 'Farbe'),
      access: actor.role === 'owner' ? { mode: 'private', devices: [] } : { mode: 'selected', devices: [actor.id] },
      createdBy: actor.id, createdAt: now(),
    };
    aff.notebooks.add(nid);
    return { id: nid };
  },
  'notebook.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'notebookId', 'patch'], 'Notizbuch');
    const nb = this.notebook(op.notebookId, actor);
    const patch = obj(op.patch);
    onlyKeys(patch, ['title', 'color'], 'Notizbuch');
    const next = {};
    if (patch.title !== undefined) next.title = str(patch.title, 'Titel', 120, { min: 1 });
    if (patch.color !== undefined) next.color = oneOf(patch.color, COLORS, 'Farbe');
    Object.assign(nb, next);
    aff.notebooks.add(nb.id);
  },
  'notebook.setAccess'(op, actor, aff) {
    if (actor.role !== 'owner') throw new OpError('Nur der Host kann Freigaben ändern', 'forbidden');
    onlyKeys(op, ['type', 'notebookId', 'access'], 'Freigabe');
    const nb = this.notebook(op.notebookId, actor);
    nb.access = access(op.access);
    nb.access.devices = nb.access.devices.filter((d) => this.data.devices[d]);
    aff.notebooks.add(nb.id);
    for (const n of Object.values(this.data.notes)) if (n.notebookId === nb.id) aff.notes.add(n.id);
  },
  'notebook.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'notebookId'], 'Notizbuch');
    const nb = this.notebook(op.notebookId, actor);
    if (actor.role !== 'owner' && nb.createdBy !== actor.id) throw new OpError('Nur der Host oder der Ersteller kann das Notizbuch löschen', 'forbidden');
    for (const n of Object.values(this.data.notes)) {
      if (n.notebookId === nb.id) { delete this.data.notes[n.id]; aff.notes.add(n.id); }
    }
    delete this.data.notebooks[nb.id];
    aff.notebooks.add(nb.id);
  },

  // ------------------------------------------------------------ Notizen --
  'note.create'(op, actor, aff) {
    onlyKeys(op, ['type', 'notebookId', 'title', 'doc', 'tags'], 'Notiz');
    const nb = this.notebook(op.notebookId, actor);
    if (Object.keys(this.data.notes).length >= LIMITS.notes) throw new OpError('Maximale Anzahl Notizen erreicht');
    const doc = op.doc === undefined ? EMPTY_DOC() : (sanitizeDoc(op.doc) || EMPTY_DOC());
    if (doc.type !== 'doc') throw new OpError('Notizinhalt ungültig');
    if (Buffer.byteLength(JSON.stringify(doc)) > LIMITS.noteBytes) throw new OpError('Notiz ist zu gross (max. 2 MB Text)');
    const t = now();
    const note = {
      id: newId('n_'), notebookId: nb.id,
      title: op.title === undefined ? '' : str(op.title, 'Titel', 200),
      doc, text: plainText(doc),
      tags: op.tags === undefined ? [] : tagList(op.tags),
      pinned: false, trashed: false, trashedAt: null,
      createdAt: t, createdBy: actor.id, updatedAt: t, updatedBy: actor.id, updatedByName: actor.name, rev: 1,
    };
    this.data.notes[note.id] = note;
    aff.notes.add(note.id);
    return { id: note.id };
  },
  'note.update'(op, actor, aff) {
    onlyKeys(op, ['type', 'noteId', 'patch'], 'Notiz');
    const note = this.note(op.noteId, actor);
    const patch = obj(op.patch);
    onlyKeys(patch, ['title', 'tags', 'pinned', 'notebookId'], 'Notiz');
    const next = {};
    if (patch.title !== undefined) next.title = str(patch.title, 'Titel', 200);
    if (patch.tags !== undefined) next.tags = tagList(patch.tags);
    if (patch.pinned !== undefined) next.pinned = bool(patch.pinned, 'Angeheftet');
    if (patch.notebookId !== undefined) next.notebookId = this.notebook(patch.notebookId, actor).id;
    Object.assign(note, next, { updatedAt: now(), updatedBy: actor.id, updatedByName: actor.name, rev: note.rev + 1 });
    aff.notes.add(note.id);
    return { rev: note.rev };
  },
  'note.trash'(op, actor, aff) {
    onlyKeys(op, ['type', 'noteId', 'trashed'], 'Notiz');
    const note = this.note(op.noteId, actor);
    note.trashed = bool(op.trashed, 'Papierkorb');
    note.trashedAt = note.trashed ? now() : null;
    note.rev += 1;
    aff.notes.add(note.id);
  },
  'note.delete'(op, actor, aff) {
    onlyKeys(op, ['type', 'noteId'], 'Notiz');
    const note = this.note(op.noteId, actor);
    delete this.data.notes[note.id];
    aff.notes.add(note.id);
  },
};

function blankTask(actor, t, fields) {
  return {
    id: newId('t_'),
    title: fields.title,
    description: fields.description || '',
    priority: fields.priority || 4,
    due: fields.due || null,
    time: fields.time || null,
    repeat: fields.repeat || null,
    done: !!fields.done,
    doneAt: fields.done ? t : null,
    labels: fields.labels || [],
    assignees: fields.assignees || [],
    cover: null,
    coverImage: null,
    checklist: [],
    comments: [],
    attachments: [],
    createdAt: t, createdBy: actor.id, updatedAt: t,
  };
}

function tagList(v) {
  if (!Array.isArray(v) || v.length > LIMITS.tags) throw new OpError('Tags ungültig');
  const out = [];
  for (const t of v) {
    const s = str(t, 'Tag', 40, { min: 1 }).replace(/^#/, '');
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

/** Migration/Reparatur beim Laden – hält die Daten konsistent. */
function repairWorkspace(data) {
  data.labels ||= {};
  data.projects ||= {};
  data.notebooks ||= {};
  data.notes ||= {};
  data.devices ||= {};
  data.invites ||= {};
  data.templates ||= {};
  data.blobGc ||= {};
  if (typeof data.blobSalt !== 'string' || Buffer.from(data.blobSalt, 'base64').length !== 32) data.blobSalt = crypto.randomBytes(32).toString('base64');
  data.settings = { port: 47800, requireApproval: true, hostEnabled: false, ...(data.settings || {}) };
  const trashLimit = now() - LIMITS.trashDays * 24 * 60 * 60 * 1000;
  for (const p of Object.values(data.projects)) {
    p.activity ||= [];
    p.access ||= { mode: 'private', devices: [] };
    p.trash = (p.trash || []).filter((x) => x && x.task && x.deletedAt > trashLimit);
    for (const t of Object.values(p.tasks)) {
      t.attachments ||= [];
      if (t.coverImage === undefined) t.coverImage = null;
    }
    if (!p.sections.length) p.sections.push({ id: newId('s_'), title: '', taskIds: [] });
    // Aufgaben ohne Liste der ersten Liste zuordnen, Waisen entfernen
    const placed = new Set();
    for (const s of p.sections) {
      s.taskIds = s.taskIds.filter((tid) => p.tasks[tid] && !placed.has(tid) && placed.add(tid));
    }
    for (const tid of Object.keys(p.tasks)) if (!placed.has(tid)) p.sections[0].taskIds.push(tid);
  }
  for (const n of Object.values(data.notes)) {
    if (!data.notebooks[n.notebookId]) delete data.notes[n.id];
  }
  if (!Object.values(data.projects).some((p) => p.inbox)) {
    const ws = new Workspace(data);
    ws.apply({ type: 'project.create', title: 'Eingang', inbox: true }, ws.ownerActor());
  }
  return data;
}

module.exports = {
  Workspace, OpError, createWorkspaceData, repairWorkspace, sanitizeDoc, plainText, nextRepeat, noteView,
  COLORS, BACKGROUNDS, LIMITS, newId, EMPTY_DOC, BLOB_ID,
};
