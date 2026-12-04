import { useEffect, useMemo, useState } from 'react';
import { Search, Hash, NotebookText, FileText, CheckCircle2, CalendarCheck2, CalendarRange, Settings, Plus, Inbox, Tag, KanbanSquare, ListTodo, BookOpen, ShieldAlert, UserPlus, Archive, KeyRound, RotateCcw, Mail, Link2 } from 'lucide-react';
import { useApp } from '../store.jsx';
import { Modal } from './ui.jsx';
import { TaskComposer } from './TaskBits.jsx';
import { RecoveryKeySetup, RestoreDialog } from './Recovery.jsx';
import { COLORS, iterTasks, ROLE_LABELS, cls } from '../util.js';

export function Palette() {
  const { view, setPalette, setRoute, setOpenTask, setQuickAdd, readOnly } = useApp();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = [];
    const cmds = [
      { group: 'Navigation', icon: CalendarCheck2, label: 'Heute', run: () => setRoute({ type: 'today' }) },
      { group: 'Navigation', icon: CalendarRange, label: 'Demnächst', run: () => setRoute({ type: 'upcoming' }) },
      { group: 'Navigation', icon: BookOpen, label: 'Alle Notizen', run: () => setRoute({ type: 'notes', notebookId: 'all' }) },
      { group: 'Navigation', icon: Tag, label: 'Labels & Filter', run: () => setRoute({ type: 'labels' }) },
      { group: 'Navigation', icon: Archive, label: 'Archiv', run: () => setRoute({ type: 'archive' }) },
      { group: 'Navigation', icon: Settings, label: 'Einstellungen', run: () => setRoute({ type: 'settings', tab: 'profile' }) },
      ...(!readOnly ? [{ group: 'Aktionen', icon: Plus, label: 'Neue Aufgabe', run: () => setQuickAdd({}) }] : []),
    ];
    if (!s) return cmds;
    for (const c of cmds) if (c.label.toLowerCase().includes(s)) out.push(c);
    for (const p of Object.values(view.projects)) {
      if (p.title.toLowerCase().includes(s)) out.push({ group: 'Projekte', icon: p.inbox ? Inbox : p.view === 'board' ? KanbanSquare : ListTodo, color: COLORS[p.color], label: p.title, run: () => setRoute({ type: 'project', id: p.id }) });
    }
    let n = 0;
    for (const { task, project } of iterTasks(view)) {
      if (n > 40) break;
      if (task.title.toLowerCase().includes(s) || task.description.toLowerCase().includes(s)) {
        n++;
        out.push({ group: 'Aufgaben', icon: CheckCircle2, label: task.title, sub: project.title, done: task.done, run: () => setOpenTask({ projectId: project.id, taskId: task.id }) });
      }
    }
    for (const nb of Object.values(view.notebooks)) {
      if (nb.title.toLowerCase().includes(s)) out.push({ group: 'Notizbücher', icon: NotebookText, color: COLORS[nb.color], label: nb.title, run: () => setRoute({ type: 'notes', notebookId: nb.id }) });
    }
    n = 0;
    for (const note of Object.values(view.notes)) {
      if (n > 30 || note.trashed) continue;
      const inTitle = note.title.toLowerCase().includes(s);
      const idx = note.text.toLowerCase().indexOf(s);
      if (inTitle || idx >= 0 || note.tags.some((t) => t.toLowerCase().includes(s))) {
        n++;
        const snippet = idx >= 0 ? `…${note.text.slice(Math.max(0, idx - 30), idx + 60).replace(/\s+/g, ' ')}…` : (view.notebooks[note.notebookId] || {}).title;
        out.push({ group: 'Notizen', icon: FileText, label: note.title || 'Ohne Titel', sub: snippet, run: () => setRoute({ type: 'notes', notebookId: note.notebookId, noteId: note.id }) });
      }
    }
    for (const l of Object.values(view.labels)) {
      if (l.name.toLowerCase().includes(s)) out.push({ group: 'Labels', icon: Tag, color: COLORS[l.color], label: l.name, run: () => setRoute({ type: 'labels', id: l.id }) });
    }
    return out;
  }, [q, view, setRoute, setOpenTask, setQuickAdd, readOnly]);
  useEffect(() => setSel(0), [q]);
  const run = (it) => { setPalette(false); it.run(); };
  let lastGroup = null;
  return (
    <Modal title="" hideHead onClose={() => setPalette(false)} className="palette">
      <div className="palette-input">
        <Search size={18} color="var(--muted)" />
        <input autoFocus placeholder="Aufgaben, Projekte, Notizen durchsuchen…" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(items.length - 1, x + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
            if (e.key === 'Enter' && items[sel]) run(items[sel]);
          }} />
        <span className="kbd">Esc</span>
      </div>
      <div className="palette-results">
        {items.map((it, i) => {
          const head = it.group !== lastGroup ? <div className="palette-group">{it.group}</div> : null;
          lastGroup = it.group;
          return (
            <div key={i}>
              {head}
              <div className={cls('palette-item', i === sel && 'kb')} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                <it.icon size={16} color={it.color || 'var(--muted)'} />
                <div className="pi-main">
                  <div style={it.done ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>{it.label}</div>
                  {it.sub && <small>{it.sub}</small>}
                </div>
              </div>
            </div>
          );
        })}
        {!items.length && <div className="hint" style={{ padding: 20, textAlign: 'center' }}>Keine Treffer für «{q}».</div>}
      </div>
    </Modal>
  );
}

// Namen der Sphere-Apps für Hinweise («laut Link aus Mail»). Die Angabe stammt aus dem Link (nicht geprüft).
const APP_NAMES = { mail: 'Mail', zenit: 'Zenit', folio: 'Folio', orbit: 'Orbit', bastion: 'Bastion', komma: 'Komma', 'sphere-office': 'Sphere Office' };

export function QuickAddModal() {
  const { quickAdd, setQuickAdd, route, view, readOnly } = useApp();
  if (!quickAdd || !view || readOnly) return null;
  const projectId = quickAdd.projectId || (route.type === 'project' && view.projects[route.id] && !view.projects[route.id].archived ? route.id : undefined);
  const fromMail = quickAdd.source === 'mail' || !!quickAdd.file;
  const fromLink = !!quickAdd.fromLink;
  const sourceName = quickAdd.source ? APP_NAMES[quickAdd.source] || null : null;
  const title = fromMail ? 'Aufgabe aus E-Mail' : fromLink ? 'Vorschlag für eine Aufgabe' : 'Schnell-Erfassung';
  return (
    <Modal title={title} onClose={() => setQuickAdd(null)} className="quickadd">
      <div className="modal-body" style={{ paddingTop: 0 }}>
        {fromLink && (
          <div className="hint link-hint" style={{ marginBottom: 8 }}>
            {fromMail ? <Mail size={13} /> : <Link2 size={13} />} Vorschlag laut Link{sourceName ? ` aus ${sourceName}` : ''} – prüfe Titel und Projekt, angelegt wird erst mit «Hinzufügen».
          </div>
        )}
        {!fromLink && fromMail && <div className="hint" style={{ marginBottom: 8 }}><Mail size={13} /> Prüfe Titel und Projekt – erst «Hinzufügen» legt die Aufgabe an.</div>}
        <TaskComposer projectId={projectId} showProjectPicker keepOpen={false} onClose={() => setQuickAdd(null)}
          defaultDue={quickAdd.due || (route.type === 'today' && !fromMail && !fromLink ? todayLocal() : null)}
          initial={quickAdd.title || quickAdd.description || quickAdd.file ? { title: quickAdd.title, description: quickAdd.description, file: quickAdd.file, literal: fromMail || fromLink } : null} />
        <div className="hint">Tipp: «morgen», «Freitag 9:00», «um 14.30», «p1», «#Projekt», «@Label», «jeden Montag» werden automatisch erkannt.</div>
      </div>
    </Modal>
  );
}
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function JoinRequests() {
  const { joinRequests, api, activeWs } = useApp();
  const r = joinRequests[0];
  if (!r) return null;
  return (
    <Modal title="Neues Gerät möchte beitreten" onClose={() => {}} closable={false} footer={(
      <>
        <button className="btn danger" onClick={() => api.host.respondJoin(r.reqId, false)}>Ablehnen</button>
        <button className="btn primary" onClick={() => api.host.respondJoin(r.reqId, true)}><UserPlus size={15} />Zulassen</button>
      </>
    )}>
      <div className="modal-body">
        <div className="status-big on" style={{ marginBottom: 12 }}>
          <div className="sb-icon"><UserPlus size={22} /></div>
          <div className="sb-text"><b>{r.userName}</b><span>{r.deviceName} · IP {r.ip} · Rolle: {ROLE_LABELS[r.role]}</span></div>
        </div>
        <div className="hint" style={{ display: 'flex', gap: 8 }}>
          <ShieldAlert size={16} color="var(--warn)" style={{ flexShrink: 0 }} />
          Lass die Anfrage nur zu, wenn du diese Person gerade eingeladen hast. Danach sieht sie nur, was du für sie freigibst.
          {activeWs !== 'local' && ' (Betrifft deinen lokalen Arbeitsbereich.)'}
        </div>
      </div>
    </Modal>
  );
}

export function Onboarding({ onDone }) {
  const { views, api, setUi, loadView, info, refreshInfo } = useApp();
  const [name, setName] = useState(views.local ? views.local.me.name : '');
  const [step, setStep] = useState('name');
  const [restore, setRestore] = useState(false);
  const siblings = (info && info.siblingFolders) || [];
  const done = async () => {
    await setUi({ onboarded: true });
    await refreshInfo();
    onDone();
  };
  const saveName = async () => {
    if (!name.trim()) return;
    await api.setProfile({ name: name.trim() });
    await loadView('local');
    setStep('recovery');
  };
  return (
    <div className="onboard drag" data-theme="dark">
      <div className="onboard-card no-drag">
        <span className="logo-mark lg" style={{ margin: '0 auto' }} />
        <h1>Willkommen bei Planwerk</h1>
        <p>Boards, Aufgaben und Notizen an einem Ort – verschlüsselt auf deinem PC und auf Wunsch mit deinem Team geteilt.</p>
        <div className="feature-row">
          <div className="feature"><KanbanSquare size={20} /><div>Boards</div></div>
          <div className="feature"><ListTodo size={20} /><div>Aufgaben</div></div>
          <div className="feature"><NotebookText size={20} /><div>Notizen</div></div>
        </div>
        {step === 'name' && (
          <>
            <input className="input" autoFocus placeholder="Wie heisst du?" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveName()} />
            <button className="btn primary lg block" style={{ marginTop: 12 }} disabled={!name.trim()} onClick={saveName}>Weiter</button>
            <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setRestore(true)}>
              <RotateCcw size={14} />{siblings.length ? `Daten von «${siblings[0].name}» übernehmen` : 'Daten von einem anderen PC übernehmen'}
            </button>
          </>
        )}
        {step === 'recovery' && (
          <>
            <div className="hint" style={{ textAlign: 'left', margin: '6px 0 14px' }}>
              <KeyRound size={14} color="var(--gold-text)" /> Ein Schritt noch: Mit einem Wiederherstellungsschlüssel kommst du auch nach einer Neuinstallation von Windows oder auf einem neuen PC wieder an deine Daten.
            </div>
            <button className="btn primary lg block" onClick={() => setStep('setup')}>Wiederherstellungsschlüssel erstellen</button>
            <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={done}>Später (Einstellungen → Daten & Sicherheit)</button>
          </>
        )}
        <div className="by-sphere">by Sphere Interactive</div>
      </div>
      {step === 'setup' && <RecoveryKeySetup onDone={done} onCancel={() => setStep('recovery')} />}
      {restore && <RestoreDialog onClose={() => setRestore(false)} preset={siblings.length === 1 ? siblings[0].path : null} />}
    </div>
  );
}
