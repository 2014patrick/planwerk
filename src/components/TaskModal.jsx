import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, AlignLeft, CheckSquare, MessageSquare, Activity, Tag, Users, Calendar, Flag, Palette, MoveRight, Copy, Trash2,
  CheckCircle2, Circle, Plus, Repeat, Hash, Inbox,
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { Avatar, DuePopover, PriorityPopover, LabelPopover, MemberPopover, Popover, Swatches, usePop, MenuItem } from './ui.jsx';
import { COLORS, PRIORITY, REPEAT_LABELS, formatDue, relTime, dateTime, memberMap, sortedProjects, inboxOf, dueClass, cls } from '../util.js';

export default function TaskModal() {
  const { view, openTask, setOpenTask } = useApp();
  const found = useMemo(() => {
    if (!openTask || !view) return null;
    const p = view.projects[openTask.projectId];
    if (p && p.tasks[openTask.taskId]) return { project: p, task: p.tasks[openTask.taskId] };
    for (const q of Object.values(view.projects)) if (q.tasks[openTask.taskId]) return { project: q, task: q.tasks[openTask.taskId] };
    return null;
  }, [view, openTask]);
  useEffect(() => {
    if (openTask && view && !found) setOpenTask(null);
  }, [openTask, view, found, setOpenTask]);
  useEffect(() => {
    if (!openTask) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.popover')) { e.stopPropagation(); setOpenTask(null); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openTask, setOpenTask]);
  if (!found) return null;
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpenTask(null); }} style={{ paddingTop: 48 }}>
      <TaskDetail key={found.task.id} project={found.project} task={found.task} onClose={() => setOpenTask(null)} />
    </div>,
    document.body,
  );
}

function TaskDetail({ project, task, onClose }) {
  const { view, op, readOnly, confirm, toast } = useApp();
  const members = memberMap(view);
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(null);
  const [comment, setComment] = useState('');
  const [newItem, setNewItem] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const titleRef = useRef(null);
  const pops = { due: usePop(), prio: usePop(), labels: usePop(), members: usePop(), cover: usePop(), move: usePop() };
  const section = project.sections.find((s) => s.taskIds.includes(task.id));
  const update = (patch) => op({ type: 'task.update', projectId: project.id, taskId: task.id, patch }).catch(() => {});

  useEffect(() => { setTitle(task.title); }, [task.title]);
  useEffect(() => {
    const el = titleRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  }, [title]);

  const saveTitle = () => {
    const t = title.trim();
    if (t && t !== task.title) update({ title: t });
    else setTitle(task.title);
  };
  const doneItems = task.checklist.filter((c) => c.done).length;
  const pct = task.checklist.length ? Math.round((doneItems / task.checklist.length) * 100) : 0;
  const activity = project.activity.filter((a) => a.taskId === task.id).slice(0, 30);

  const toggleDone = async () => {
    await update({ done: !task.done });
    if (!task.done && task.repeat) toast(`Erledigt – nächste Wiederholung geplant`, 'success');
  };

  return (
    <div className="modal task-modal" style={{ maxWidth: 920, height: 'min(820px, calc(100vh - 80px))' }}>
      {task.cover && <div style={{ height: 44, background: COLORS[task.cover], flexShrink: 0 }} />}
      <div style={{ position: 'absolute', right: 10, top: 10, zIndex: 2 }}>
        <button className="icon-btn" onClick={onClose} title="Schliessen (Esc)" style={task.cover ? { color: '#fff' } : undefined}><X size={18} /></button>
      </div>
      <div className="tm-grid">
        <div className="tm-main">
          <div className="row" style={{ alignItems: 'flex-start', gap: 12, marginTop: 14 }}>
            <button className={cls('cbox', task.priority < 4 && `p${task.priority}`, task.done && 'on')} style={{ width: 22, height: 22, marginTop: 9 }} onClick={() => !readOnly && toggleDone()}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4"><polyline points="20 6 9 17 4 12" /></svg>
            </button>
            <textarea ref={titleRef} className="tm-title" rows={1} value={title} readOnly={readOnly} maxLength={300}
              onChange={(e) => setTitle(e.target.value.replace(/\n/g, ''))} onBlur={saveTitle}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
          </div>
          <div className="tm-where">
            in {project.inbox ? <><Inbox size={13} /> Eingang</> : <><Hash size={13} color={COLORS[project.color]} /> {project.title}</>}
            {section && section.title && <> · Liste <b style={{ color: 'var(--text-2)' }}>{section.title}</b></>}
            {task.done && <span className="chip" style={{ background: 'rgba(48,164,108,.15)', color: '#48c78e' }}>Erledigt</span>}
          </div>

          <div className="tm-props">
            <div className="tm-prop">
              <span className="label">Fälligkeit</span>
              <button className={cls('btn sm', task.due && `due-${dueClass(task.due, task.done)}`)} disabled={readOnly} onClick={pops.due.open}>
                {task.repeat ? <Repeat size={14} /> : <Calendar size={14} />}
                {task.due ? formatDue(task.due, task.time) : 'Kein Datum'}
                {task.repeat && <span className="hint">· {REPEAT_LABELS[task.repeat]}</span>}
              </button>
            </div>
            <div className="tm-prop">
              <span className="label">Priorität</span>
              <button className="btn sm" disabled={readOnly} onClick={pops.prio.open} style={task.priority < 4 ? { color: PRIORITY[task.priority].color } : undefined}>
                <Flag size={14} fill={task.priority < 4 ? PRIORITY[task.priority].color : 'none'} />{PRIORITY[task.priority].label}
              </button>
            </div>
            <div className="tm-prop">
              <span className="label">Labels</span>
              <div className="row wrap">
                {task.labels.map((l) => view.labels[l] && <span key={l} className="chip label" style={{ background: COLORS[view.labels[l].color] }}>{view.labels[l].name}</span>)}
                {!readOnly && <button className="btn sm" onClick={pops.labels.open}><Plus size={14} />{task.labels.length ? '' : 'Label'}</button>}
              </div>
            </div>
            <div className="tm-prop">
              <span className="label">Zuständig</span>
              <div className="row">
                <span className="avatars">{task.assignees.map((a) => members[a] && <Avatar key={a} member={members[a]} />)}</span>
                {!readOnly && <button className="btn sm" onClick={pops.members.open}><Plus size={14} />{task.assignees.length ? '' : 'Person'}</button>}
              </div>
            </div>
          </div>

          <div className="tm-block">
            <div className="tm-block-head"><h4><AlignLeft size={17} />Beschreibung</h4>
              {desc === null && task.description && !readOnly && <button className="btn sm" onClick={() => setDesc(task.description)}>Bearbeiten</button>}
            </div>
            {desc !== null ? (
              <>
                <textarea className="textarea" autoFocus rows={6} value={desc} maxLength={20000} onChange={(e) => setDesc(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) { update({ description: desc }); setDesc(null); } }} placeholder="Details, Links, Notizen…" />
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn sm primary" onClick={() => { update({ description: desc }); setDesc(null); }}>Speichern</button>
                  <button className="btn sm ghost" onClick={() => setDesc(null)}>Abbrechen</button>
                  <span className="hint">Ctrl + Enter speichert</span>
                </div>
              </>
            ) : (
              <div className={cls('desc-view', !task.description && 'empty-desc')} onClick={() => !readOnly && setDesc(task.description)}>
                {task.description || (readOnly ? 'Keine Beschreibung.' : 'Eine ausführlichere Beschreibung hinzufügen…')}
              </div>
            )}
          </div>

          <div className="tm-block">
            <div className="tm-block-head"><h4><CheckSquare size={17} />Checkliste</h4>
              {task.checklist.length > 0 && <span className="hint">{doneItems}/{task.checklist.length}</span>}
            </div>
            {task.checklist.length > 0 && (
              <div className="row" style={{ marginBottom: 8 }}>
                <span className="hint" style={{ width: 34 }}>{pct}%</span>
                <div className={cls('progress', pct === 100 && 'full')}><div style={{ width: `${pct}%` }} /></div>
              </div>
            )}
            {task.checklist.map((c) => (
              <div key={c.id} className={cls('cl-item', c.done && 'done')}>
                <button className={cls('cbox sq', c.done && 'on')} onClick={() => !readOnly && op({ type: 'checklist.update', projectId: project.id, taskId: task.id, itemId: c.id, patch: { done: !c.done } })}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4"><polyline points="20 6 9 17 4 12" /></svg>
                </button>
                {editItem && editItem.id === c.id ? (
                  <input className="input" style={{ height: 30 }} autoFocus value={editItem.text} onChange={(e) => setEditItem({ ...editItem, text: e.target.value })}
                    onBlur={() => { if (editItem.text.trim() && editItem.text !== c.text) op({ type: 'checklist.update', projectId: project.id, taskId: task.id, itemId: c.id, patch: { text: editItem.text.trim() } }); setEditItem(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditItem(null); }} />
                ) : (
                  <span className="cl-text" onClick={() => !readOnly && setEditItem({ id: c.id, text: c.text })}>{c.text}</span>
                )}
                {!readOnly && <button className="icon-btn sm" title="Entfernen" onClick={() => op({ type: 'checklist.remove', projectId: project.id, taskId: task.id, itemId: c.id })}><X size={14} /></button>}
              </div>
            ))}
            {!readOnly && (newItem !== null ? (
              <div style={{ marginTop: 6 }}>
                <input className="input" autoFocus placeholder="Eintrag hinzufügen" value={newItem} maxLength={500} onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && newItem.trim()) { await op({ type: 'checklist.add', projectId: project.id, taskId: task.id, text: newItem.trim() }).catch(() => {}); setNewItem(''); }
                    if (e.key === 'Escape') { e.stopPropagation(); setNewItem(null); }
                  }} />
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="btn sm primary" onClick={async () => { if (newItem.trim()) { await op({ type: 'checklist.add', projectId: project.id, taskId: task.id, text: newItem.trim() }).catch(() => {}); setNewItem(''); } }}>Hinzufügen</button>
                  <button className="btn sm ghost" onClick={() => setNewItem(null)}>Fertig</button>
                </div>
              </div>
            ) : (
              <button className="btn sm" style={{ marginTop: 6 }} onClick={() => setNewItem('')}><Plus size={14} />Eintrag hinzufügen</button>
            ))}
          </div>

          <div className="tm-block">
            <div className="tm-block-head"><h4><MessageSquare size={17} />Kommentare</h4></div>
            {!readOnly && (
              <div className="comment">
                <Avatar member={view.me} />
                <div className="comment-body">
                  <textarea className="textarea" style={{ minHeight: 44 }} rows={comment ? 3 : 1} placeholder="Kommentar schreiben…" value={comment} maxLength={5000}
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter' && e.ctrlKey && comment.trim()) { await op({ type: 'comment.add', projectId: project.id, taskId: task.id, text: comment.trim() }).catch(() => {}); setComment(''); }
                    }} />
                  {comment.trim() && (
                    <button className="btn sm primary" style={{ marginTop: 6 }} onClick={async () => { await op({ type: 'comment.add', projectId: project.id, taskId: task.id, text: comment.trim() }).catch(() => {}); setComment(''); }}>Kommentieren</button>
                  )}
                </div>
              </div>
            )}
            {[...task.comments].reverse().map((c) => (
              <div key={c.id} className="comment">
                <Avatar member={members[c.by] || { name: c.byName, color: 'grau' }} />
                <div className="comment-body">
                  <div className="comment-meta"><b>{(members[c.by] || {}).name || c.byName}</b><span title={dateTime(c.at)}>{relTime(c.at)}</span>
                    {!readOnly && (c.by === view.me.id || view.me.role === 'owner') && (
                      <button className="btn ghost sm" style={{ height: 22, marginLeft: 'auto' }} onClick={() => op({ type: 'comment.delete', projectId: project.id, taskId: task.id, commentId: c.id })}>Löschen</button>
                    )}
                  </div>
                  <div className="comment-text">{c.text}</div>
                </div>
              </div>
            ))}
          </div>

          {activity.length > 0 && (
            <div className="tm-block">
              <div className="tm-block-head"><h4><Activity size={17} />Aktivität</h4></div>
              {activity.map((a) => (
                <div key={a.id} className="activity">
                  <Avatar member={members[a.by] || { name: a.byName || '?', color: 'grau' }} size="sm" />
                  <div><b>{(members[a.by] || {}).name || a.byName}</b> {a.text}<small title={dateTime(a.at)}>{relTime(a.at)}</small></div>
                </div>
              ))}
            </div>
          )}
          <div className="hint" style={{ marginTop: 10 }}>Erstellt {relTime(task.createdAt)} · zuletzt geändert {relTime(task.updatedAt)}</div>
        </div>

        <div className="tm-side">
          {!readOnly && (
            <>
              <button className="btn block" style={{ marginBottom: 6, ...(task.done ? {} : { background: 'rgba(48,164,108,.14)', borderColor: 'rgba(48,164,108,.45)', color: '#48c78e' }) }} onClick={toggleDone}>
                {task.done ? <Circle size={16} /> : <CheckCircle2 size={16} />}{task.done ? 'Wieder öffnen' : 'Als erledigt markieren'}
              </button>
              <div className="side-label">Zur Karte hinzufügen</div>
              <button className="side-btn" onClick={pops.members.open}><Users size={15} />Mitglieder</button>
              <button className="side-btn" onClick={pops.labels.open}><Tag size={15} />Labels</button>
              <button className="side-btn" onClick={() => setNewItem('')}><CheckSquare size={15} />Checkliste</button>
              <button className="side-btn" onClick={pops.due.open}><Calendar size={15} />Fälligkeit<span className="sb-val">{task.due ? formatDue(task.due, task.time) : ''}</span></button>
              <button className="side-btn" onClick={pops.prio.open}><Flag size={15} />Priorität<span className="sb-val">{PRIORITY[task.priority].short}</span></button>
              <button className="side-btn" onClick={pops.cover.open}><Palette size={15} />Cover</button>
              <div className="side-label">Aktionen</div>
              <button className="side-btn" onClick={pops.move.open}><MoveRight size={15} />Verschieben</button>
              <button className="side-btn" onClick={async () => { await op({ type: 'task.duplicate', projectId: project.id, taskId: task.id }).catch(() => {}); toast('Aufgabe dupliziert', 'success'); }}><Copy size={15} />Duplizieren</button>
              <button className="side-btn danger" onClick={async () => {
                const ok = await confirm({ title: 'Aufgabe löschen?', message: `«${task.title}» wird endgültig gelöscht.`, confirmLabel: 'Löschen', danger: true });
                if (ok) { await op({ type: 'task.delete', projectId: project.id, taskId: task.id }).catch(() => {}); onClose(); }
              }}><Trash2 size={15} />Löschen</button>
            </>
          )}
          {readOnly && <div className="hint">Du hast nur Leserechte für diesen Arbeitsbereich.</div>}
        </div>
      </div>

      {pops.due.anchor && <DuePopover anchor={pops.due.anchor} onClose={pops.due.close} due={task.due} time={task.time} repeat={task.repeat} onChange={update} />}
      {pops.prio.anchor && <PriorityPopover anchor={pops.prio.anchor} onClose={pops.prio.close} value={task.priority} onChange={(p) => update({ priority: p })} />}
      {pops.labels.anchor && (
        <LabelPopover anchor={pops.labels.anchor} onClose={pops.labels.close} value={task.labels} onChange={(l) => update({ labels: l })} labels={view.labels}
          canCreate onCreate={async (name, color) => (await op({ type: 'label.create', name, color })).id} />
      )}
      {pops.members.anchor && <MemberPopover anchor={pops.members.anchor} onClose={pops.members.close} value={task.assignees} onChange={(a) => update({ assignees: a })} members={view.members} />}
      {pops.cover.anchor && (
        <Popover anchor={pops.cover.anchor} onClose={pops.cover.close} width={240}>
          <div className="pop-title">Cover</div>
          <div style={{ padding: 8 }}><Swatches value={task.cover} onChange={(c) => update({ cover: c })} /></div>
          {task.cover && <MenuItem icon={X} onClick={() => { update({ cover: null }); pops.cover.close(); }}>Cover entfernen</MenuItem>}
        </Popover>
      )}
      {pops.move.anchor && <MovePopover anchor={pops.move.anchor} onClose={pops.move.close} project={project} task={task} />}
    </div>
  );
}

function MovePopover({ anchor, onClose, project, task }) {
  const { view, op, toast } = useApp();
  const projects = [inboxOf(view), ...sortedProjects(view)].filter(Boolean).filter((p) => !p.archived);
  const [pid, setPid] = useState(project.id);
  const target = view.projects[pid];
  const [sid, setSid] = useState(target.sections[0].id);
  useEffect(() => { setSid(view.projects[pid].sections[0].id); }, [pid]); // eslint-disable-line
  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <div className="pop-title">Verschieben</div>
      <div style={{ padding: '0 8px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <select className="select" value={pid} onChange={(e) => setPid(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.inbox ? 'Eingang' : p.title}</option>)}
        </select>
        <select className="select" value={sid} onChange={(e) => setSid(e.target.value)}>
          {target.sections.map((s) => <option key={s.id} value={s.id}>{s.title || 'Ohne Abschnitt'}</option>)}
        </select>
        <button className="btn primary" onClick={async () => {
          await op({ type: 'task.move', projectId: project.id, taskId: task.id, toProjectId: pid, toSectionId: sid }).catch(() => {});
          toast(`Nach «${target.inbox ? 'Eingang' : target.title}» verschoben`, 'success');
          onClose();
        }}>Verschieben</button>
      </div>
    </Popover>
  );
}
