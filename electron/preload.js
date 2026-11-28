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
]);

contextBridge.exposeInMainWorld('planwerk', {
  info: () => call('app:info'),
  setUi: (patch) => call('ui:set', patch),
  workspaces: () => call('ws:list'),
  view: (wsId) => call('ws:view', wsId),
  op: (wsId, op) => call('ws:op', wsId, op),
  setProfile: (p) => call('profile:set', p),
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
  backup: {
    export: (password) => call('backup:export', password),
    import: (password) => call('backup:import', password),
    openFolder: () => call('backup:openFolder'),
  },
  update: {
    state: () => call('update:state'),
    check: () => call('update:check'),
    install: () => call('update:install'),
  },
  openExternal: (url) => call('shell:open', url),
  on: (channel, cb) => {
    if (!EVENTS.has(channel)) throw new Error('Unbekanntes Ereignis');
    const listener = (_e, ...args) => cb(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
