import { useEffect, useState } from 'react';
import { WifiOff, Eye, RefreshCw, AlertTriangle, X, CheckCircle2, ExternalLink } from 'lucide-react';
import { useApp } from './store.jsx';
import { inAppLeiste } from './util.js';
import Sidebar from './components/Sidebar.jsx';
import ProjectView from './components/ProjectView.jsx';
import { TodayView, UpcomingView, LabelsView, ArchiveView } from './components/Views.jsx';
import NotesView from './components/Notes.jsx';
import Settings from './components/Settings.jsx';
import TaskModal from './components/TaskModal.jsx';
import { Palette, QuickAddModal, JoinRequests, Onboarding } from './components/Overlays.jsx';
import { LockedScreen } from './components/Recovery.jsx';
import { Toasts, ConfirmHost } from './components/ui.jsx';
import { parseEml, emlDescription } from './eml.js';
import { relTime } from './util.js';

export default function App() {
  const { info, view, route, palette, setPalette, setQuickAdd, readOnly, wsMeta, online, api, activeWs, setRoute, op, ui, toast } = useApp();
  const [onboarded, setOnboarded] = useState(true);
  const [warnings, setWarnings] = useState([]);
  useEffect(() => { if (info) { setOnboarded(!!info.ui.onboarded); setWarnings(info.warnings || []); } }, [info]);

  useEffect(() => {
    const onKey = (e) => {
      if (inAppLeiste(e)) return;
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

  // E-Mail (.eml) ins Fenster ziehen → Aufgabe daraus machen (Mail anhängen)
  useEffect(() => {
    const isEml = (f) => /\.eml$/i.test(f.name) || f.type === 'message/rfc822';
    const over = (e) => {
      if (document.querySelector('.overlay')) return;
      if ([...(e.dataTransfer.items || [])].some((i) => i.kind === 'file')) e.preventDefault();
    };
    const drop = async (e) => {
      if (document.querySelector('.overlay') || e.defaultPrevented) return;
      const files = [...e.dataTransfer.files];
      const eml = files.find(isEml);
      e.preventDefault();
      if (!eml) return;
      if (readOnly) { toast('Nur Leserechte – keine neuen Aufgaben möglich.', 'error'); return; }
      try {
        if (eml.size > 30 * 1024 * 1024) throw new Error('E-Mail ist zu gross');
        const m = parseEml(await eml.text());
        setQuickAdd({ title: m.subject, description: emlDescription(m), file: eml, source: 'mail' });
      } catch (err) { toast(`E-Mail konnte nicht gelesen werden: ${err.message}`, 'error'); }
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [readOnly, setQuickAdd, toast]);

  if (!info) return <div className="app" />;
  if (info.locked) return <><LockedScreen /><Toasts /></>;
  if (!onboarded && activeWs === 'local' && view) return <><Onboarding onDone={() => setOnboarded(true)} /><Toasts /></>;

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
  else if (route.type === 'archive') content = <ArchiveView />;
  else if (route.type === 'notes') content = <NotesView key={`${activeWs}-${route.notebookId}`} />;
  else content = <TodayView />;

  return (
    <div className="app" data-density={ui.density || 'normal'}>
      <Sidebar />
      <main className="main">
        <UpdateResultBanner />
        {warnings.length > 0 && activeWs === 'local' && (
          <div className="offline-banner warn">
            <AlertTriangle size={15} />
            <span style={{ flex: 1 }}>{warnings.join(' ')}</span>
            <button className="icon-btn sm" onClick={() => setWarnings([])}><X size={14} /></button>
          </div>
        )}
        {wsMeta && wsMeta.kind === 'remote' && !online && route.type !== 'settings' && (
          <div className="offline-banner">
            <WifiOff size={15} />
            <span style={{ flex: 1 }}>
              {wsMeta.status === 'error' ? wsMeta.error : `Verbindung zu «${wsMeta.label}» unterbrochen – verbinde automatisch neu.`}
              {view && wsMeta.cachedAt ? ` Du siehst den Stand von ${relTime(wsMeta.cachedAt)} (nur lesen).` : ' Änderungen sind solange gesperrt.'}
            </span>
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

/** Nach einem Update einmal: hat es geklappt? (Ergebnis kommt vom Hauptprozess, siehe updater.js) */
function UpdateResultBanner() {
  const { api, updateState: u, ui } = useApp();
  const r = u && u.lastResult;
  if (!r) return null;
  const dismiss = () => api.update.dismissResult().catch(() => {});
  if (r.ok) {
    return (
      <div className="update-banner ok" role="status">
        <CheckCircle2 size={15} />
        <span className="grow">Planwerk ist jetzt auf Version <b>{r.version}</b>.</span>
        <button className="btn sm" onClick={dismiss}>OK</button>
      </div>
    );
  }
  const retry = !r.blocked && ui.autoUpdate !== false;
  return (
    <div className="update-banner warn" role="alert">
      <AlertTriangle size={15} />
      <span className="grow">
        Das Update auf Version <b>{r.version}</b> konnte nicht eingespielt werden.{r.error ? ` Grund: ${r.error}.` : ''} Deine Daten sind nicht betroffen.{' '}
        {retry
          ? 'Planwerk versucht es beim nächsten Beenden nochmals – ohne neuen Download.'
          : 'Lade die neue Version von der Download-Seite und installiere sie von Hand (Planwerk vorher beenden).'}
      </span>
      <button className={retry ? 'btn sm' : 'btn sm primary'} onClick={() => api.openExternal(u.releaseUrl).catch(() => {})}><ExternalLink size={14} />Zur Download-Seite</button>
      <button className="btn sm" onClick={dismiss}>Schliessen</button>
    </div>
  );
}
