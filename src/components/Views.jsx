import { useMemo, useState } from 'react';
import { CalendarCheck2, CalendarRange, Plus, PartyPopper, Tags, Tag, Pencil, Trash2, Check, X, ArrowRight, Archive, ArchiveRestore, Hash } from 'lucide-react';
import { useApp } from '../store.jsx';
import { TaskRow, TaskComposer } from './TaskBits.jsx';
import { Empty, Swatches, usePop, Popover } from './ui.jsx';
import { iterTasks, todayStr, addDays, formatDayHeader, parseDate, COLORS, cls, sortedProjects, relTime } from '../util.js';

const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function sortTasks(a, b) {
  return (a.task.time || '99').localeCompare(b.task.time || '99') || a.task.priority - b.task.priority || a.task.createdAt - b.task.createdAt;
}

function Header({ icon: Icon, title, sub, children }) {
  return (
    <div className="page-head drag">
      <div className="page-title"><Icon size={20} color="var(--gold-text)" />{title}{sub && <span className="page-sub">{sub}</span>}</div>
      <div className="head-actions">{children}</div>
    </div>
  );
}

export function TodayView() {
  const { view, readOnly, op, ui } = useApp();
  const [adding, setAdding] = useState(false);
  const today = todayStr();
  const d = parseDate(today);
  const { overdue, todays } = useMemo(() => {
    const o = []; const t = [];
    for (const x of iterTasks(view)) {
      if (!x.task.due) continue;
      if (x.task.due < today && !x.task.done) o.push(x);
      else if (x.task.due === today && (!x.task.done || ui.hideDone === false)) t.push(x);
    }
    return { overdue: o.sort((a, b) => a.task.due.localeCompare(b.task.due) || sortTasks(a, b)), todays: t.sort(sortTasks) };
  }, [view, today, ui.hideDone]);
  const reschedule = async () => {
    for (const { task, project } of overdue) {
      await op({ type: 'task.update', projectId: project.id, taskId: task.id, patch: { due: today } }, { silent: true }).catch(() => {});
    }
  };
  return (
    <>
      <Header icon={CalendarCheck2} title="Heute" sub={`${WD[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}`} />
      <div className="main-body">
        <div className="list-view">
          {overdue.length > 0 && (
            <div className="lv-section">
              <div className="lv-section-head">
                <h3 style={{ color: 'var(--danger)' }}>Überfällig <span className="count">{overdue.length}</span></h3>
                {!readOnly && <button className="btn ghost sm" onClick={reschedule}><ArrowRight size={14} />Auf heute verschieben</button>}
              </div>
              {overdue.map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
            </div>
          )}
          <div className="lv-section">
            {overdue.length > 0 && <div className="lv-section-head"><h3>Heute <span className="count">{todays.length}</span></h3></div>}
            {todays.map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
            {!readOnly && (adding
              ? <TaskComposer defaultDue={today} showProjectPicker onClose={() => setAdding(false)} />
              : <button className="inline-add" onClick={() => setAdding(true)}><span className="plus"><Plus size={15} /></span>Aufgabe hinzufügen</button>)}
          </div>
          {!overdue.length && !todays.length && !adding && (
            <Empty icon={PartyPopper} title="Alles erledigt für heute">Geniesse den Tag – oder plane schon mal unter «Demnächst».</Empty>
          )}
        </div>
      </div>
    </>
  );
}

export function UpcomingView() {
  const { view, readOnly, ui } = useApp();
  const [adding, setAdding] = useState(null);
  const today = todayStr();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const groups = useMemo(() => {
    const g = { overdue: [], later: [] };
    for (const day of days) g[day] = [];
    for (const x of iterTasks(view)) {
      if (!x.task.due || (x.task.done && ui.hideDone !== false)) continue;
      if (x.task.due < today) { if (!x.task.done) g.overdue.push(x); } else if (g[x.task.due]) g[x.task.due].push(x);
      else g.later.push(x);
    }
    for (const k of Object.keys(g)) g[k].sort((a, b) => (a.task.due || '').localeCompare(b.task.due || '') || sortTasks(a, b));
    return g;
  }, [view, today, ui.hideDone]); // eslint-disable-line
  return (
    <>
      <Header icon={CalendarRange} title="Demnächst" sub="Die nächsten 14 Tage" />
      <div className="main-body">
        <div className="list-view">
          {groups.overdue.length > 0 && (
            <div className="lv-section">
              <div className="day-head"><h3 style={{ color: 'var(--danger)' }}>Überfällig</h3><span className="hint">{groups.overdue.length}</span></div>
              {groups.overdue.map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
            </div>
          )}
          {days.map((day) => (
            <div key={day} className="lv-section">
              <div className="day-head"><h3>{formatDayHeader(day)}</h3><span className="hint">{groups[day].length || ''}</span></div>
              {groups[day].map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
              {!readOnly && (adding === day
                ? <TaskComposer defaultDue={day} showProjectPicker onClose={() => setAdding(null)} />
                : <button className="inline-add" onClick={() => setAdding(day)}><span className="plus"><Plus size={15} /></span>Aufgabe hinzufügen</button>)}
            </div>
          ))}
          {groups.later.length > 0 && (
            <div className="lv-section">
              <div className="day-head"><h3>Später</h3><span className="hint">{groups.later.length}</span></div>
              {groups.later.map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function LabelsView({ labelId }) {
  const { view, setRoute, op, readOnly, confirm, ui } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('blau');
  const labels = Object.values(view.labels).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const counts = useMemo(() => {
    const c = {};
    for (const { task } of iterTasks(view)) if (!task.done) for (const l of task.labels) c[l] = (c[l] || 0) + 1;
    return c;
  }, [view]);
  const current = labelId && view.labels[labelId];
  const tasks = useMemo(() => {
    if (!current) return [];
    return [...iterTasks(view)].filter((x) => x.task.labels.includes(current.id) && (!x.task.done || ui.hideDone === false));
  }, [view, current, ui.hideDone]);

  return (
    <>
      <Header icon={Tags} title={current ? current.name : 'Labels & Filter'} sub={current ? `${tasks.length} Aufgabe(n)` : `${labels.length} Labels`}>
        {current && <button className="btn sm" onClick={() => setRoute({ type: 'labels' })}>Alle Labels</button>}
      </Header>
      <div className="main-body">
        <div className="list-view">
          {current ? (
            <>
              {tasks.map((x) => <TaskRow key={x.task.id} task={x.task} project={x.project} showProject />)}
              {!tasks.length && <Empty icon={Tag} title="Keine offenen Aufgaben">Mit diesem Label ist gerade nichts zu tun.</Empty>}
            </>
          ) : (
            <>
              <div className="lv-section-head"><h3>Labels</h3>
                {!readOnly && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} />Neues Label</button>}
              </div>
              {creating && (
                <div className="composer">
                  <input className="c-title" autoFocus placeholder="Name des Labels" value={name} maxLength={40} onChange={(e) => setName(e.target.value)}
                    onKeyDown={async (e) => { if (e.key === 'Enter' && name.trim()) { await op({ type: 'label.create', name: name.trim(), color }); setName(''); setCreating(false); } }} />
                  <div style={{ marginTop: 10 }}><Swatches value={color} onChange={setColor} /></div>
                  <div className="c-foot"><span className="spacer" />
                    <button className="btn sm ghost" onClick={() => setCreating(false)}>Abbrechen</button>
                    <button className="btn sm primary" disabled={!name.trim()} onClick={async () => { await op({ type: 'label.create', name: name.trim(), color }); setName(''); setCreating(false); }}>Erstellen</button>
                  </div>
                </div>
              )}
              {labels.map((l) => (
                <LabelRow key={l.id} label={l} count={counts[l.id] || 0} onOpen={() => setRoute({ type: 'labels', id: l.id })}
                  onDelete={async () => {
                    const ok = await confirm({ title: 'Label löschen?', message: `«${l.name}» wird von allen Aufgaben entfernt.`, confirmLabel: 'Löschen', danger: true });
                    if (ok) op({ type: 'label.delete', labelId: l.id }).catch(() => {});
                  }} />
              ))}
              {!labels.length && <Empty icon={Tags} title="Noch keine Labels">Labels helfen, Aufgaben projektübergreifend zu finden (z. B. @Kunde, @Warten).</Empty>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function LabelRow({ label, count, onOpen, onDelete }) {
  const { op, readOnly, view } = useApp();
  const [edit, setEdit] = useState(null);
  const pop = usePop();
  return (
    <div className="task-row" onClick={onOpen}>
      <Tag size={17} color={COLORS[label.color]} style={{ marginTop: 2 }} />
      <div className="task-main">
        {edit !== null ? (
          <input className="input" style={{ height: 30 }} autoFocus value={edit} onClick={(e) => e.stopPropagation()} onChange={(e) => setEdit(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && edit.trim()) { await op({ type: 'label.update', labelId: label.id, patch: { name: edit.trim() } }).catch(() => {}); setEdit(null); }
              if (e.key === 'Escape') setEdit(null);
            }} onBlur={() => setEdit(null)} />
        ) : <div className="task-title">{label.name}</div>}
      </div>
      <span className="hint">{count}</span>
      {!readOnly && (
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn sm" title="Farbe" onClick={pop.open}><span className="dot" style={{ background: COLORS[label.color], width: 12, height: 12 }} /></button>
          <button className="icon-btn sm" title="Umbenennen" onClick={() => setEdit(label.name)}><Pencil size={14} /></button>
          {view.me.role === 'owner' && <button className="icon-btn sm" title="Löschen" onClick={onDelete}><Trash2 size={14} /></button>}
        </div>
      )}
      {pop.anchor && (
        <Popover anchor={pop.anchor} onClose={pop.close} width={200} align="right">
          <div style={{ padding: 8 }}><Swatches value={label.color} onChange={(c) => { op({ type: 'label.update', labelId: label.id, patch: { color: c } }); pop.close(); }} /></div>
        </Popover>
      )}
    </div>
  );
}

export function ArchiveView() {
  const { view, setRoute, op, readOnly, confirm } = useApp();
  const list = sortedProjects(view).filter((p) => p.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      <Header icon={Archive} title="Archiv" sub={`${list.length} Projekt${list.length === 1 ? '' : 'e'}`} />
      <div className="main-body">
        <div className="list-view">
          <div className="hint" style={{ marginBottom: 12 }}>Archivierte Projekte sind ausgeblendet, aber vollständig erhalten. Wiederherstellen holt sie zurück in die Seitenleiste.</div>
          {list.map((p) => {
            const open = Object.values(p.tasks).filter((t) => !t.done).length;
            return (
              <div key={p.id} className="task-row" onClick={() => setRoute({ type: 'project', id: p.id })}>
                <Hash size={17} color={COLORS[p.color]} style={{ marginTop: 2 }} />
                <div className="task-main">
                  <div className="task-title">{p.title}</div>
                  <div className="task-meta"><span className="hint">{Object.keys(p.tasks).length} Aufgaben · {open} offen · zuletzt geändert {relTime(p.updatedAt)}</span></div>
                </div>
                {!readOnly && (
                  <div className="row-actions show" onClick={(e) => e.stopPropagation()}>
                    <button className="btn sm" onClick={() => op({ type: 'project.update', projectId: p.id, patch: { archived: false } }).catch(() => {})}><ArchiveRestore size={14} />Wiederherstellen</button>
                    {(view.me.role === 'owner' || p.createdBy === view.me.id) && (
                      <button className="icon-btn sm" title="Endgültig löschen" onClick={async () => {
                        const ok = await confirm({ title: 'Projekt löschen?', message: `«${p.title}» mit ${Object.keys(p.tasks).length} Aufgaben wird endgültig gelöscht.`, confirmLabel: 'Endgültig löschen', danger: true });
                        if (ok) op({ type: 'project.delete', projectId: p.id }).catch(() => {});
                      }}><Trash2 size={14} /></button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!list.length && <Empty icon={Archive} title="Archiv ist leer">Über «…» → «Archivieren» blendest du abgeschlossene Projekte aus, ohne sie zu löschen.</Empty>}
        </div>
      </div>
    </>
  );
}

export { cls, Check, X };
