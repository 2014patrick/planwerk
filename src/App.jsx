import { useEffect, useState } from 'react';
import { WifiOff, Eye, RefreshCw } from 'lucide-react';
import { useApp } from './store.jsx';
import Sidebar from './components/Sidebar.jsx';
import ProjectView from './components/ProjectView.jsx';
import { TodayView, UpcomingView, LabelsView } from './components/Views.jsx';
import NotesView from './components/Notes.jsx';
import Settings from './components/Settings.jsx';
import TaskModal from './components/TaskModal.jsx';
import { Palette, QuickAddModal, JoinRequests, Onboarding } from './components/Overlays.jsx';
import { Toasts, ConfirmHost } from './components/ui.jsx';

export default function App() {
  const { info, view, route, palette, setPalette, setQuickAdd, readOnly, wsMeta, online, api, activeWs, setRoute, op, ui } = useApp();
  const [onboarded, setOnboarded] = useState(true);
  useEffect(() => { if (info) setOnboarded(!!info.ui.onboarded); }, [info]);

  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n' && !readOnly && view) {
        e.preventDefault();
        const nb = route.type === 'notes' && view.notebooks[route.notebookId] ? route.notebookId : (Object.values(view.notebooks)[0] || {}).id;
        if (nb) op({ type: 'note.create', notebookId: nb }).then((r) => setRoute({ type: 'notes', notebookId: nb, noteId: r.id, focus: true })).catch(() => {});
        return;
      }
      if (typing || document.querySelector('.overlay')) return;
      if ((e.key === 'q' || e.key === 'Q') && !e.ctrlKey && !e.altKey && !readOnly) { e.preventDefault(); setQuickAdd({}); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !readOnly) { e.preventDefault(); setQuickAdd({}); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPalette, setQuickAdd, readOnly, view, route, op, setRoute]);

  if (!info) return <div className="app" />;
  if (!onboarded && activeWs === 'local' && view) return <Onboarding onDone={() => setOnboarded(true)} />;

  let content = null;
  if (route.type === 'settings') content = <Settings tab={route.tab} />;
  else if (!view) {
    content = (
      <div className="empty" style={{ marginTop: 80 }}>
        <div className="empty-ico"><RefreshCw size={26} /></div>
        <h3>Verbinde mit dem Host…</h3>
        <div>{wsMeta && wsMeta.error ? wsMeta.error : 'Die Daten werden geladen, sobald die Verbindung steht.'}</div>
      </div>
    );
  } else if (route.type === 'project') content = <ProjectView key={route.id} projectId={route.id} />;
  else if (route.type === 'upcoming') content = <UpcomingView />;
  else if (route.type === 'labels') content = <LabelsView labelId={route.id} />;
  else if (route.type === 'notes') content = <NotesView key={`${activeWs}-${route.notebookId}`} />;
  else content = <TodayView />;

  return (
    <div className="app" data-density={ui.density || 'normal'}>
      <Sidebar />
      <main className="main">
        {wsMeta && wsMeta.kind === 'remote' && !online && route.type !== 'settings' && (
          <div className="offline-banner">
            <WifiOff size={15} />
            <span style={{ flex: 1 }}>{wsMeta.status === 'error' ? wsMeta.error : `Verbindung zu «${wsMeta.label}» unterbrochen – verbinde automatisch neu… Änderungen sind solange gesperrt.`}</span>
            <button className="btn sm" onClick={() => api.conn.reconnect(wsMeta.id)}><RefreshCw size={14} />Jetzt verbinden</button>
          </div>
        )}
        {view && online && view.me.role === 'viewer' && route.type !== 'settings' && (
          <div className="readonly-banner"><Eye size={14} />Du hast in diesem Arbeitsbereich nur Leserechte.</div>
        )}
        {content}
      </main>
      <TaskModal />
      {palette && view && <Palette />}
      <QuickAddModal />
      <JoinRequests />
      <ConfirmHost />
      <Toasts />
    </div>
  );
}
