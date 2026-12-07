import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { applyDelta } from './util.js';
import { darstellungAnwenden } from '../vendor/sphere-core/design/darstellung.mjs';

const api = window.planwerk;
const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }) {
  const [info, setInfo] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [views, setViews] = useState({});
  const [activeWs, setActiveWsState] = useState('local');
  const [route, setRouteState] = useState({ type: 'today' });
  const [toasts, setToasts] = useState([]);
  const [hostStatus, setHostStatus] = useState(null);
  const [updateState, setUpdateState] = useState(null);
  const [joinRequests, setJoinRequests] = useState([]);
  const [openTask, setOpenTask] = useState(null);
  const [quickAdd, setQuickAdd] = useState(null);
  const [palette, setPalette] = useState(false);
  const [confirmState, setConfirmState] = useState(null);
  const [pairPending, setPairPending] = useState(false);
  const [connectCode, setConnectCode] = useState('');
  const [orbitTimes, setOrbitTimes] = useState({});
  const [ui, setUiState] = useState({ theme: 'dark' });
  const activeRef = useRef(activeWs);
  activeRef.current = activeWs;

  /** Kurze Meldung; optional mit Knopf (z. B. «Rückgängig»). */
  const toast = useCallback((text, kind = 'info', opts = {}) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { id, text, kind, action: opts.action || null }]);
    const ms = opts.duration || (opts.action ? 8000 : kind === 'error' || kind === 'warn' ? 6000 : 3200);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
    return id;
  }, []);
  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const loadView = useCallback(async (wsId) => {
    const v = await api.view(wsId);
    setViews((all) => ({ ...all, [wsId]: v }));
    return v;
  }, []);

  const refreshInfo = useCallback(async () => {
    const i = await api.info();
    setInfo(i);
    setUiState(i.ui);
    return i;
  }, []);

  const handleIntents = useCallback(async () => {
    let list = [];
    try { list = await api.intents(); } catch { return; }
    for (const it of list) {
      if (it.type === 'quick-add') setQuickAdd({});
      if (it.type === 'task') {
        // Vorschlag aus einem Link (z. B. «Aufgabe in Planwerk» in Mail): nur vorausfüllen – angelegt wird erst mit «Hinzufügen»
        setActiveWsState('local');
        setQuickAdd({
          title: it.title, description: [it.description, it.link].filter(Boolean).join('\n\n'), due: it.due || null,
          source: it.source, hint: it.hint || '', fromLink: true, wsId: 'local',
        });
      }
      if (it.type === 'connect') { setConnectCode(it.code); setRouteState({ type: 'settings', tab: 'connect' }); }
      if (it.type === 'open-task') { setActiveWsState('local'); setOpenTask({ projectId: it.projectId, taskId: it.taskId }); }
    }
  }, []);

  // ------------------------------------------------------------ Start --
  useEffect(() => {
    (async () => {
      const i = await refreshInfo();
      document.documentElement.dataset.theme = i.ui.theme || 'dark';
      // Personalisierung (Akzent, Dichte; die Grösse setzt der Hauptprozess als Zoom) – auch gesperrt
      darstellungAnwenden(document.documentElement, i.ui.darstellung);
      if (i.locked) return;
      const list = await api.workspaces();
      setWorkspaces(list);
      await Promise.all(list.map((w) => loadView(w.id).catch(() => null)));
      setHostStatus(await api.host.status());
      setUpdateState(await api.update.state());
      api.integrations.orbitTimes().then(setOrbitTimes).catch(() => {});
      if (i.ui.lastRoute && i.ui.lastRoute.type !== 'settings') setRouteState(i.ui.lastRoute);
      handleIntents();
    })();
    const offs = [
      api.on('ws:delta', (wsId, d) => setViews((all) => (all[wsId] ? { ...all, [wsId]: applyDelta(all[wsId], d) } : all))),
      api.on('ws:snapshot', (wsId, v) => setViews((all) => {
        if (v) return { ...all, [wsId]: v };
        const { [wsId]: _gone, ...rest } = all;
        return rest;
      })),
      api.on('ws:list', (list) => setWorkspaces(list)),
      api.on('ws:reset', async () => {
        await loadView('local');
        toast('Sicherung wiederhergestellt', 'success');
      }),
      api.on('host:status', (s) => setHostStatus(s)),
      api.on('host:joinRequest', (r) => setJoinRequests((list) => [...list.filter((x) => x.reqId !== r.reqId), r])),
      api.on('host:joinClosed', (reqId) => setJoinRequests((list) => list.filter((x) => x.reqId !== reqId))),
      api.on('conn:pending', () => setPairPending(true)),
      api.on('update:state', (s) => setUpdateState(s)),
      api.on('app:intent', () => handleIntents()),
      api.on('integrations:changed', () => api.integrations.orbitTimes().then(setOrbitTimes).catch(() => {})),
    ];
    return () => offs.forEach((f) => f());
  }, [loadView, toast, refreshInfo, handleIntents]);

  useEffect(() => {
    if (hostStatus && hostStatus.pendingJoins) setJoinRequests(hostStatus.pendingJoins);
  }, [hostStatus && hostStatus.pendingJoins && hostStatus.pendingJoins.length]); // eslint-disable-line

  const setRoute = useCallback((r) => {
    setRouteState(r);
    if (r.type !== 'settings' && activeRef.current === 'local') api.setUi({ lastRoute: r }).catch(() => {});
  }, []);

  const setActiveWs = useCallback((id) => {
    setActiveWsState(id);
    setRouteState({ type: 'today' });
    setOpenTask(null);
    if (!views[id]) loadView(id).catch(() => {});
  }, [views, loadView]);

  const setUi = useCallback(async (patch) => {
    const next = await api.setUi(patch);
    setUiState(next);
    if (patch.theme) document.documentElement.dataset.theme = patch.theme;
    if (patch.darstellung) darstellungAnwenden(document.documentElement, next.darstellung);
  }, []);

  const view = views[activeWs] || null;
  const wsMeta = workspaces.find((w) => w.id === activeWs) || null;
  const online = !wsMeta || wsMeta.kind === 'local' || wsMeta.status === 'online';
  const readOnly = !view || view.me.role === 'viewer' || !online;

  /** Führt eine Operation im aktiven Arbeitsbereich aus. */
  const op = useCallback(async (operation, { silent = false } = {}) => {
    try {
      return await api.op(activeRef.current, operation);
    } catch (e) {
      if (!silent) toast(e.message, 'error');
      throw e;
    }
  }, [toast]);

  /** Sofortige lokale Änderung (z. B. Drag & Drop), danach Abgleich. */
  const optimistic = useCallback(async (projectId, mutate, operation) => {
    const wsId = activeRef.current;
    setViews((all) => {
      const v = all[wsId];
      if (!v || !v.projects[projectId]) return all;
      const p = structuredClone(v.projects[projectId]);
      mutate(p);
      return { ...all, [wsId]: { ...v, projects: { ...v.projects, [projectId]: p } } };
    });
    try {
      return await api.op(wsId, operation);
    } catch (e) {
      toast(e.message, 'error');
      loadView(wsId).catch(() => {});
      throw e;
    }
  }, [toast, loadView]);

  /** Aufgabe löschen – landet im Papierkorb, mit «Rückgängig». */
  const deleteTask = useCallback(async (projectId, task) => {
    const wsId = activeRef.current;
    await api.op(wsId, { type: 'task.delete', projectId, taskId: task.id });
    toast(`«${task.title.slice(0, 40)}» gelöscht`, 'info', {
      action: {
        label: 'Rückgängig',
        run: () => api.op(wsId, { type: 'task.restore', projectId, taskId: task.id }).catch((e) => toast(e.message, 'error')),
      },
    });
  }, [toast]);

  const confirm = useCallback((opts) => new Promise((resolve) => {
    setConfirmState({ ...opts, resolve: (v) => { setConfirmState(null); resolve(v); } });
  }), []);

  const value = useMemo(() => ({
    api, info, setInfo, refreshInfo, workspaces, views, view, activeWs, setActiveWs, wsMeta, online, readOnly,
    route, setRoute, toasts, toast, dismissToast, hostStatus, setHostStatus, updateState, joinRequests, setJoinRequests,
    openTask, setOpenTask, quickAdd, setQuickAdd, palette, setPalette, op, optimistic, loadView, deleteTask,
    confirmState, confirm, pairPending, setPairPending, ui, setUi, connectCode, setConnectCode, orbitTimes,
  }), [info, refreshInfo, workspaces, views, view, activeWs, setActiveWs, wsMeta, online, readOnly, route, setRoute, toasts, toast,
    dismissToast, hostStatus, updateState, joinRequests, openTask, quickAdd, palette, op, optimistic, loadView, deleteTask,
    confirmState, confirm, pairPending, ui, setUi, connectCode, orbitTimes]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
