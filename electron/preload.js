'use strict';
// Einzige Brücke zwischen Oberfläche und Hauptprozess. Es werden nur fest
// definierte Funktionen freigegeben – kein Zugriff auf Node, Dateien o. Ä.
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Unbekannter Fehler');
  return r.value;
}

const EVENTS = new Set([
  'ws:delta', 'ws:snapshot', 'ws:list', 'ws:reset',
  'host:status', 'host:joinRequest', 'host:joinClosed',
  'conn:pending', 'update:state',
  'note:update', 'note:awareness', 'note:reset',
  'app:intent', 'integrations:changed',
]);

const u8 = (v) => (v instanceof Uint8Array ? v : new Uint8Array(v));

contextBridge.exposeInMainWorld('planwerk', {
  info: () => call('app:info'),
  intents: () => call('app:intents'),
  setUi: (patch) => call('ui:set', patch),
  setSystem: (patch) => call('system:set', patch),
  quit: () => call('app:quit'),
  workspaces: () => call('ws:list'),
  view: (wsId) => call('ws:view', wsId),
  op: (wsId, op) => call('ws:op', wsId, op),
  setProfile: (p) => call('profile:set', p),
  templates: () => call('templates:builtin'),
  notes: {
    open: (wsId, noteId) => call('note:open', wsId, noteId),
    close: (wsId, noteId) => call('note:close', wsId, noteId),
    update: (wsId, noteId, update) => call('note:update', wsId, noteId, u8(update)),
    awareness: (wsId, noteId, update) => call('note:awareness', wsId, noteId, u8(update)),
  },
  files: {
    put: (wsId, data, mime) => call('blob:put', wsId, u8(data), mime),
    open: (wsId, attachment) => call('attachment:open', wsId, attachment),
    save: (wsId, attachment) => call('attachment:save', wsId, attachment),
  },
  host: {
    status: () => call('host:status'),
    setEnabled: (on) => call('host:setEnabled', !!on),
    settings: (patch) => call('host:settings', patch),
    createInvite: (role) => call('host:createInvite', role),
    revokeInvite: (id) => call('host:revokeInvite', id),
    updateDevice: (id, patch) => call('host:updateDevice', id, patch),
    removeDevice: (id) => call('host:removeDevice', id),
    respondJoin: (reqId, accept) => call('host:respondJoin', reqId, !!accept),
    copy: (text) => call('host:copy', text),
  },
  conn: {
    pair: (code, userName) => call('conn:pair', code, userName),
    update: (id, patch) => call('conn:update', id, patch),
    remove: (id) => call('conn:remove', id),
    reconnect: (id) => call('conn:reconnect', id),
  },
  recovery: {
    begin: () => call('recovery:begin'),
    copy: () => call('recovery:copy'),
    confirm: (answers) => call('recovery:confirm', answers),
    cancel: () => call('recovery:cancel'),
    unlock: (code) => call('recovery:unlock', code),
    fresh: () => call('recovery:fresh'),
  },
  restore: {
    pick: (kind) => call('restore:pick', kind),
    describe: (p) => call('restore:describe', p),
    run: (p, secret) => call('restore:run', p, secret),
  },
  backup: {
    export: (password) => call('backup:export', password),
    import: (password) => call('backup:import', password),
    openFolder: () => call('backup:openFolder'),
    list: () => call('backup:list'),
  },
  integrations: {
    status: () => call('integrations:status'),
    enable: (kind, opts) => call('integrations:enable', kind, opts),
    disable: (kind) => call('integrations:disable', kind),
    renew: (kind) => call('integrations:renew', kind),
    copyCode: (kind) => call('integrations:copyCode', kind),
    orbitTimes: () => call('integrations:orbitTimes'),
    openFolder: () => call('integrations:openFolder'),
  },
  update: {
    state: () => call('update:state'),
    check: () => call('update:check'),
    install: () => call('update:install'),
    dismissResult: () => call('update:dismissResult'),
  },
  verbund: {
    termin: (wsId, projectId, taskId) => call('verbund:termin', wsId, projectId, taskId),
  },
  openExternal: (url) => call('shell:open', url),
  on: (channel, cb) => {
    if (!EVENTS.has(channel)) throw new Error('Unbekanntes Ereignis');
    const listener = (_e, ...args) => cb(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});

// App-Leiste der Sphere-Apps (gemeinsamer Kern): nur diese drei Kanäle, nur Katalog-IDs, keine Pfade.
// Rückfragen («an diesem Ort starten?») zeigt der Hauptprozess.
contextBridge.exposeInMainWorld('sphereVerbund', {
  liste: () => ipcRenderer.invoke('sphere-verbund:liste'),
  // eigenesFenster: Umschalt+Klick in der Leiste – nicht im gleichen Fenster wechseln
  starten: (id, o) => ipcRenderer.invoke('sphere-verbund:starten', String(id), { eigenesFenster: !!(o && o.eigenesFenster === true) }),
  installieren: (id) => ipcRenderer.invoke('sphere-verbund:installieren', String(id)),
});
