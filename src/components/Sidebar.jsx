import { useEffect, useMemo, useState } from 'react';
import {
  Inbox, CalendarCheck2, CalendarRange, Search, Plus, Settings, Star, ChevronDown, Hash, KanbanSquare, List,
  BookOpen, NotebookText, Trash2, Server, Download, Link2, Laptop, Tags, Users, Lock, Archive, Zap, LayoutTemplate, KeyRound,
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { Popover, MenuItem, Avatar, Modal, Swatches, usePop } from './ui.jsx';
import { COLORS, BACKGROUNDS, ROLE_LABELS, iterTasks, sortedProjects, inboxOf, todayStr, cls } from '../util.js';
import AppLeisteKnopf from './AppLeiste.jsx';

const STATUS_TEXT = { online: 'Verbunden', connecting: 'Verbinde…', offline: 'Getrennt', error: 'Fehler' };

export default function Sidebar() {
  const { view, route, setRoute, workspaces, activeWs, setActiveWs, wsMeta, setQuickAdd, setPalette, hostStatus, updateState, readOnly, api, info } = useApp();
  const wsPop = usePop();
  const [newProject, setNewProject] = useState(false);
  const [newNotebook, setNewNotebook] = useState(false);

  const counts = useMemo(() => {
    if (!view) return { today: 0, overdue: 0, inbox: 0 };
    const today = todayStr();
    let t = 0; let o = 0; let inbox = 0;
    for (const { task, project } of iterTasks(view)) {
      if (task.done) continue;
      if (project.inbox) inbox++;
      if (task.due && task.due < today) o++;
      else if (task.due === today) t++;
    }
    return { today: t + o, overdue: o, inbox };
  }, [view]);

  if (!view) return <aside className="sidebar"><div className="sb-top drag"><AppLeisteKnopf /><Brand /></div></aside>;
  const projects = sortedProjects(view).filter((p) => !p.archived);
  const archivedCount = sortedProjects(view).filter((p) => p.archived).length;
  const inbox = inboxOf(view);
  const notebooks = Object.values(view.notebooks).sort((a, b) => a.title.localeCompare(b.title, 'de'));
  const noteCount = (nbId) => Object.values(view.notes).filter((n) => n.notebookId === nbId && !n.trashed).length;
  const trashCount = Object.values(view.notes).filter((n) => n.trashed).length;
  const isLocal = activeWs === 'local';
  const me = view.me;
  const is = (r) => route.type === r.type && (r.id === undefined || route.id === r.id) && (r.notebookId === undefined || route.notebookId === r.notebookId);

  return (
    <aside className="sidebar">
      <div className="sb-top drag"><AppLeisteKnopf /><Brand /></div>

      <button className="ws-switch no-drag" onClick={wsPop.open}>
        {isLocal ? <Laptop size={18} color="var(--gold-text)" /> : <Server size={18} color="var(--gold-text)" />}
        <span className="ws-name">
          <b>{view.workspace.name}</b>
          <small>{isLocal ? 'Dieses Gerät' : `${wsMeta && wsMeta.hostName ? wsMeta.hostName + ' · ' : ''}${STATUS_TEXT[wsMeta ? wsMeta.status : 'offline']}`}</small>
        </span>
        {!isLocal && <span className={cls('dot', wsMeta ? wsMeta.status : 'offline')} />}
        <ChevronDown size={16} color="var(--muted)" />
      </button>
      {wsPop.anchor && (
        <Popover anchor={wsPop.anchor} onClose={wsPop.close} width={268}>
          <div className="pop-title">Arbeitsbereiche</div>
          {workspaces.map((w) => (
            <MenuItem key={w.id} icon={w.kind === 'local' ? Laptop : Server} checked={w.id === activeWs} onClick={() => { setActiveWs(w.id); wsPop.close(); }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{w.label}</span>
                {w.kind === 'remote' && <span className={cls('dot', w.status)} title={STATUS_TEXT[w.status]} />}
              </div>
              <div className="hint" style={{ fontSize: 11.5 }}>{w.kind === 'local' ? 'Lokal auf diesem Gerät' : `Host: ${w.host}`}</div>
            </MenuItem>
          ))}
          <div className="menu-sep" />
          <MenuItem icon={Link2} onClick={() => { wsPop.close(); setRoute({ type: 'settings', tab: 'connect' }); }}>Mit einem Host verbinden…</MenuItem>
          {isLocal && <MenuItem icon={Users} onClick={() => { wsPop.close(); setRoute({ type: 'settings', tab: 'team' }); }}>Team einladen…</MenuItem>}
        </Popover>
      )}

      <div className="sb-actions">
        {!readOnly && (
          <button className="nav-item add" onClick={() => setQuickAdd({})}>
            <span className="nav-ico"><Plus size={18} strokeWidth={2.4} /></span>
            <span className="nav-label">Aufgabe hinzufügen</span>
            <span className="kbd">Q</span>
          </button>
        )}
        <button className="nav-item" onClick={() => setPalette(true)}>
          <span className="nav-ico"><Search size={17} /></span>
          <span className="nav-label">Suchen</span>
          <span className="kbd">Ctrl K</span>
        </button>
      </div>

      <div className="sb-scroll">
        {inbox && (
          <NavItem icon={Inbox} label="Eingang" active={is({ type: 'project', id: inbox.id })} onClick={() => setRoute({ type: 'project', id: inbox.id })} count={counts.inbox} />
        )}
        <NavItem icon={CalendarCheck2} label="Heute" active={is({ type: 'today' })} onClick={() => setRoute({ type: 'today' })} count={counts.today} alert={counts.overdue > 0} />
        <NavItem icon={CalendarRange} label="Demnächst" active={is({ type: 'upcoming' })} onClick={() => setRoute({ type: 'upcoming' })} />
        <NavItem icon={Tags} label="Labels & Filter" active={is({ type: 'labels' })} onClick={() => setRoute({ type: 'labels' })} />

        <div className="sb-section">
          <div className="sb-section-head">
            <span>Projekte</span>
            {!readOnly && <button className="icon-btn sm" title="Neues Projekt" onClick={() => setNewProject(true)}><Plus size={15} /></button>}
          </div>
          {projects.map((p) => (
            <NavItem
              key={p.id}
              icon={() => <Hash size={16} color={COLORS[p.color]} />}
              label={p.title}
              active={is({ type: 'project', id: p.id })}
              onClick={() => setRoute({ type: 'project', id: p.id })}
              count={Object.values(p.tasks).filter((t) => !t.done).length || ''}
              extra={(
                <>
                  {isLocal && p.access.mode !== 'private' && <Users size={13} color="var(--muted)" title="Freigegeben" />}
                  {p.favorite && <Star size={13} fill="var(--gold)" color="var(--gold-text)" />}
                </>
              )}
            />
          ))}
          {!projects.length && <div className="hint" style={{ padding: '4px 10px' }}>{isLocal ? 'Noch keine Projekte.' : 'Keine freigegebenen Projekte.'}</div>}
          {archivedCount > 0 && (
            <NavItem icon={Archive} label="Archiv" active={route.type === 'archive'} onClick={() => setRoute({ type: 'archive' })} count={archivedCount} />
          )}
        </div>

        <div className="sb-section">
          <div className="sb-section-head">
            <span>Notizen</span>
            {!readOnly && <button className="icon-btn sm" title="Neues Notizbuch" onClick={() => setNewNotebook(true)}><Plus size={15} /></button>}
          </div>
          <NavItem icon={BookOpen} label="Alle Notizen" active={route.type === 'notes' && route.notebookId === 'all'} onClick={() => setRoute({ type: 'notes', notebookId: 'all' })} />
          {notebooks.map((nb) => (
            <NavItem
              key={nb.id}
              icon={() => <NotebookText size={16} color={COLORS[nb.color]} />}
              label={nb.title}
              active={route.type === 'notes' && route.notebookId === nb.id}
              onClick={() => setRoute({ type: 'notes', notebookId: nb.id })}
              count={noteCount(nb.id) || ''}
              extra={isLocal && nb.access.mode !== 'private' ? <Users size={13} color="var(--muted)" /> : null}
            />
          ))}
          <NavItem icon={Trash2} label="Papierkorb" active={route.type === 'notes' && route.notebookId === 'trash'} onClick={() => setRoute({ type: 'notes', notebookId: 'trash' })} count={trashCount || ''} />
        </div>
      </div>

      <div className="sb-bottom">
        {isLocal && info && info.recovery && !info.recovery.set && (
          <button className="update-pill warn" onClick={() => setRoute({ type: 'settings', tab: 'security' })}>
            <KeyRound size={15} /> Wiederherstellungsschlüssel einrichten
          </button>
        )}
        {updateState && updateState.status === 'ready' && (
          <button className="update-pill" onClick={() => api.update.install()}>
            <Download size={15} /> Update {updateState.version} bereit – neu starten
          </button>
        )}
        {isLocal && hostStatus && (
          <button className="host-pill" onClick={() => setRoute({ type: 'settings', tab: 'team' })}>
            <span className={cls('dot', hostStatus.running ? 'online' : 'offline')} />
            <span style={{ flex: 1, textAlign: 'left' }}>
              {hostStatus.running ? `Host aktiv · ${hostStatus.online} verbunden` : 'Nur dieses Gerät'}
            </span>
            {hostStatus.running ? <Users size={14} /> : <Lock size={14} />}
          </button>
        )}
        <div className="me-row">
          <Avatar member={me} />
          <span className="me-name">
            <b>{me.name}</b>
            <small>{ROLE_LABELS[me.role]}{!isLocal && wsMeta ? ` · ${wsMeta.label}` : ''}</small>
          </span>
          <button className={cls('icon-btn', route.type === 'settings' && 'on')} title="Einstellungen" onClick={() => setRoute({ type: 'settings', tab: 'profile' })}><Settings size={18} /></button>
        </div>
      </div>

      {newProject && <NewProjectModal onClose={() => setNewProject(false)} />}
      {newNotebook && <NewNotebookModal onClose={() => setNewNotebook(false)} />}
    </aside>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <span className="logo-mark" />
      <span className="wordmark"><b>PLANWERK</b><small>SPHERE INTERACTIVE</small></span>
    </div>
  );
}

function NavItem({ icon: Icon, label, active, onClick, count, alert, extra }) {
  return (
    <button className={cls('nav-item', active && 'active')} onClick={onClick}>
      <span className="nav-ico"><Icon size={17} /></span>
      <span className="nav-label">{label}</span>
      {extra}
      {count !== undefined && count !== 0 && <span className={cls('count', alert && 'alert')}>{count}</span>}
    </button>
  );
}

function NewProjectModal({ onClose }) {
  const { op, setRoute, api, view, ui, confirm } = useApp();
  const [title, setTitle] = useState('');
  const [color, setColor] = useState(null);
  const [background, setBackground] = useState(null);
  const [tpl, setTpl] = useState({ kind: 'builtin', key: 'kanban' });
  const [builtin, setBuiltin] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.templates().then((t) => setBuiltin(t.projects)).catch(() => {}); }, [api]);
  const own = view.templates || [];
  const groups = useMemo(() => {
    const g = {};
    for (const t of builtin) {
      if (t.group === 'Elektro' && ui.elektro === false) continue;
      (g[t.group] ||= []).push({ kind: 'builtin', key: t.key, title: t.title, description: t.description, lists: t.lists, tasks: t.tasks, view: t.view });
    }
    if (own.length) g['Eigene Vorlagen'] = own.map((t) => ({ kind: 'own', key: t.id, title: t.title, description: `${t.lists.length} Listen · ${t.tasks} Karten`, lists: t.lists, tasks: t.tasks, view: t.view }));
    return g;
  }, [builtin, own, ui.elektro]);
  const selected = Object.values(groups).flat().find((t) => t.kind === tpl.kind && t.key === tpl.key);
  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const r = await op({
        type: 'project.create', title: title.trim(),
        ...(tpl.kind === 'own' ? { templateId: tpl.key } : { template: tpl.key }),
        ...(color ? { color } : {}), ...(background ? { background } : {}),
      });
      setRoute({ type: 'project', id: r.id });
      onClose();
    } catch { setBusy(false); }
  };
  return (
    <Modal title="Neues Projekt" wide onClose={onClose} footer={(
      <>
        <button className="btn ghost" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" onClick={submit} disabled={!title.trim() || busy}>Projekt erstellen</button>
      </>
    )}>
      <div className="modal-body">
        <div className="field">
          <label>Name</label>
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="z. B. EFH Müller, Oensingen" maxLength={120} />
        </div>
        <div className="field">
          <label>Vorlage</label>
          <div className="tpl-groups">
            {Object.entries(groups).map(([g, list]) => (
              <div key={g}>
                <div className="tpl-group">{g === 'Elektro' ? <Zap size={13} /> : g === 'Eigene Vorlagen' ? <LayoutTemplate size={13} /> : null}{g}</div>
                <div className="tpl-grid">
                  {list.map((t) => (
                    <button key={`${t.kind}-${t.key}`} className={cls('tpl', tpl.kind === t.kind && tpl.key === t.key && 'on')} onClick={() => setTpl({ kind: t.kind, key: t.key })}>
                      <span className="tpl-ico">{t.view === 'list' ? <List size={16} /> : <KanbanSquare size={16} />}</span>
                      <b>{t.title}</b>
                      <span>{t.description}</span>
                      {t.kind === 'own' && (
                        <span className="tpl-del" role="button" title="Vorlage löschen" onClick={async (e) => {
                          e.stopPropagation();
                          if (await confirm({ title: 'Vorlage löschen?', message: `«${t.title}» wird gelöscht. Bestehende Projekte bleiben unverändert.`, confirmLabel: 'Löschen', danger: true })) {
                            op({ type: 'template.delete', templateId: t.key }).then(() => setTpl({ kind: 'builtin', key: 'kanban' })).catch(() => {});
                          }
                        }}><Trash2 size={13} /></span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {selected && selected.lists && selected.lists.length > 0 && (
            <span className="hint">Listen: {selected.lists.join(' · ')}{selected.tasks ? ` · ${selected.tasks} vorbereitete Karten` : ''}</span>
          )}
        </div>
        <div className="row" style={{ alignItems: 'flex-start', gap: 24 }}>
          <div className="field"><label>Farbe</label><Swatches value={color} onChange={setColor} /></div>
          <div className="field">
            <label>Hintergrund (Board)</label>
            <div className="swatches">
              {Object.entries(BACKGROUNDS).map(([k, name]) => (
                <button key={k} className={cls('swatch', `bg-${k}`, background === k && 'on')} style={{ width: 46, height: 30 }} title={name} onClick={() => setBackground(k)} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function NewNotebookModal({ onClose }) {
  const { op, setRoute } = useApp();
  const [title, setTitle] = useState('');
  const [color, setColor] = useState('gold');
  const submit = async () => {
    if (!title.trim()) return;
    const r = await op({ type: 'notebook.create', title: title.trim(), color });
    setRoute({ type: 'notes', notebookId: r.id });
    onClose();
  };
  return (
    <Modal title="Neues Notizbuch" onClose={onClose} footer={(
      <>
        <button className="btn ghost" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" onClick={submit} disabled={!title.trim()}>Erstellen</button>
      </>
    )}>
      <div className="modal-body">
        <div className="field">
          <label>Name</label>
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="z. B. Besprechungen" maxLength={120} />
        </div>
        <div className="field"><label>Farbe</label><Swatches value={color} onChange={setColor} /></div>
      </div>
    </Modal>
  );
}
