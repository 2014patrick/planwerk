import { useEffect, useMemo, useState } from 'react';
import { Search, Hash, NotebookText, FileText, CheckCircle2, CalendarCheck2, CalendarRange, Settings, Plus, Inbox, Tag, KanbanSquare, ListTodo, BookOpen, ShieldAlert, UserPlus } from 'lucide-react';
import { useApp } from '../store.jsx';
import { Modal } from './ui.jsx';
import { TaskComposer } from './TaskBits.jsx';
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

export function QuickAddModal() {
  const { quickAdd, setQuickAdd, route, view } = useApp();
  if (!quickAdd || !view) return null;
  const projectId = quickAdd.projectId || (route.type === 'project' && view.projects[route.id] ? route.id : undefined);
  return (
    <Modal title="Schnell-Erfassung" onClose={() => setQuickAdd(null)} className="quickadd">
      <div className="modal-body" style={{ paddingTop: 0 }}>
        <TaskComposer projectId={projectId} showProjectPicker keepOpen={false} onClose={() => setQuickAdd(null)}
          defaultDue={route.type === 'today' ? todayLocal() : null} />
        <div className="hint">Tipp: «morgen», «Freitag 9:00», «p1», «#Projekt», «@Label», «jeden Montag» werden automatisch erkannt.</div>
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
          <ShieldAlert size={16} color="var(--gold)" style={{ flexShrink: 0 }} />
          Lass die Anfrage nur zu, wenn du diese Person gerade eingeladen hast. Danach sieht sie nur, was du für sie freigibst.
          {activeWs !== 'local' && ' (Betrifft deinen lokalen Arbeitsbereich.)'}
        </div>
      </div>
    </Modal>
  );
}

export function Onboarding({ onDone }) {
  const { views, api, setUi, loadView } = useApp();
  const [name, setName] = useState(views.local ? views.local.me.name : '');
  const done = async () => {
    if (!name.trim()) return;
    await api.setProfile({ name: name.trim() });
    await loadView('local');
    await setUi({ onboarded: true });
    onDone();
  };
  return (
    <div className="onboard drag">
      <div className="onboard-card no-drag">
        <span className="logo-mark lg" style={{ margin: '0 auto' }} />
        <h1>Willkommen bei Planwerk</h1>
        <p>Boards, Aufgaben und Notizen an einem Ort – verschlüsselt auf deinem PC und auf Wunsch mit deinem Team geteilt.</p>
        <div className="feature-row">
          <div className="feature"><KanbanSquare size={20} /><div>Boards</div></div>
          <div className="feature"><ListTodo size={20} /><div>Aufgaben</div></div>
          <div className="feature"><NotebookText size={20} /><div>Notizen</div></div>
        </div>
        <input className="input" autoFocus placeholder="Wie heisst du?" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && done()} />
        <button className="btn primary lg block" style={{ marginTop: 12 }} disabled={!name.trim()} onClick={done}>Los geht's</button>
        <div className="by-sphere">by Sphere Interactive</div>
      </div>
    </div>
  );
}
