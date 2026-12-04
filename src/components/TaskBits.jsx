import { useMemo, useRef, useState } from 'react';
import { CheckSquare, MessageSquare, AlignLeft, Flag, Calendar, Tag, Hash, GripVertical, Repeat, Inbox, Paperclip, Timer, Mail } from 'lucide-react';
import { useApp } from '../store.jsx';
import { Avatar, TaskCheck, DueBadge, DuePopover, PriorityPopover, LabelPopover, usePop } from './ui.jsx';
import { COLORS, PRIORITY, parseQuickAdd, sortedProjects, inboxOf, formatDue, memberMap, REPEAT_LABELS, cls, blobUrl, formatMinutes, inkOn } from '../util.js';
import { uploadFile } from '../files.js';

export function useTaskActions() {
  const { op, toast } = useApp();
  return {
    toggle: async (project, task) => {
      const r = await op({ type: 'task.update', projectId: project.id, taskId: task.id, patch: { done: !task.done } }).catch(() => null);
      if (r && !task.done && task.repeat) toast(`Erledigt – wiederholt sich ${REPEAT_LABELS[task.repeat].toLowerCase()}`, 'success');
      else if (r && !task.done) toast(`«${task.title.slice(0, 40)}» erledigt`, 'success');
    },
  };
}

function Meta({ task, project, showProject, view, compact }) {
  const { orbitTimes, activeWs } = useApp();
  const members = memberMap(view);
  const doneItems = task.checklist.filter((c) => c.done).length;
  const booked = activeWs === 'local' ? orbitTimes[task.id] : undefined;
  return (
    <>
      <DueBadge task={task} />
      {task.priority < 4 && compact && (
        <span className="badge" style={{ color: PRIORITY[task.priority].color }}><Flag size={13} fill={PRIORITY[task.priority].color} />{PRIORITY[task.priority].short}</span>
      )}
      {task.description && compact && <span className="badge" title="Beschreibung"><AlignLeft size={13} /></span>}
      {task.checklist.length > 0 && (
        <span className={cls('badge', doneItems === task.checklist.length && 'done')}><CheckSquare size={13} />{doneItems}/{task.checklist.length}</span>
      )}
      {task.comments.length > 0 && <span className="badge"><MessageSquare size={13} />{task.comments.length}</span>}
      {task.attachments && task.attachments.length > 0 && <span className="badge" title="Anhänge"><Paperclip size={13} />{task.attachments.length}</span>}
      {booked > 0 && <span className="badge" title="In Orbit gebucht"><Timer size={13} />{formatMinutes(booked)}</span>}
      {!compact && task.labels.map((lid) => view.labels[lid] && (
        <span key={lid} className="badge"><Tag size={12} color={COLORS[view.labels[lid].color]} />{view.labels[lid].name}</span>
      ))}
      {showProject && project && (
        <span className="proj-tag" style={{ marginLeft: 'auto' }}>
          {project.inbox ? <Inbox size={12} /> : <Hash size={12} color={COLORS[project.color]} />}{project.title}
        </span>
      )}
      {task.assignees.length > 0 && (
        <span className="avatars" style={showProject ? undefined : { marginLeft: 'auto' }}>
          {task.assignees.slice(0, 3).map((a) => <Avatar key={a} member={members[a] || { name: '?', color: 'grau' }} size="sm" />)}
        </span>
      )}
    </>
  );
}

/** Karte im Board (Trello-Stil). */
export function TaskCard({ task, project, provided, snapshot }) {
  const { view, setOpenTask, readOnly, activeWs } = useApp();
  const { toggle } = useTaskActions();
  const coverAtt = task.coverImage && task.attachments ? task.attachments.find((a) => a.id === task.coverImage) : null;
  return (
    <div
      ref={provided.innerRef}
      {...provided.draggableProps}
      {...provided.dragHandleProps}
      className={cls('card', task.done && 'done', snapshot.isDragging && 'dragging')}
      onClick={() => setOpenTask({ projectId: project.id, taskId: task.id })}
      style={provided.draggableProps.style}
    >
      {coverAtt && <div className="card-cover-img"><img src={blobUrl(activeWs, coverAtt.blob)} alt="" loading="lazy" draggable={false} /></div>}
      {!coverAtt && task.cover && <div className="card-cover" style={{ background: COLORS[task.cover] }} />}
      <div className="card-body">
        {task.labels.length > 0 && (
          <div className="card-labels">
            {task.labels.map((lid) => view.labels[lid] && (
              <span key={lid} className="card-label" style={{ background: COLORS[view.labels[lid].color], color: inkOn(COLORS[view.labels[lid].color]) }}>{view.labels[lid].name}</span>
            ))}
          </div>
        )}
        <div className="card-title">
          <span className="check-btn"><TaskCheck task={task} onToggle={() => toggle(project, task)} disabled={readOnly} /></span>
          <span className="ttl">{task.title}</span>
        </div>
        <div className="card-meta"><Meta task={task} project={project} view={view} compact /></div>
      </div>
    </div>
  );
}

/** Zeile in der Listenansicht (Todoist-Stil). */
export function TaskRow({ task, project, provided, snapshot, showProject }) {
  const { view, setOpenTask, readOnly, op } = useApp();
  const { toggle } = useTaskActions();
  const duePop = usePop();
  const prioPop = usePop();
  const dragProps = provided ? { ref: provided.innerRef, ...provided.draggableProps, style: provided.draggableProps.style } : {};
  const update = (patch) => op({ type: 'task.update', projectId: project.id, taskId: task.id, patch });
  return (
    <div
      {...dragProps}
      className={cls('task-row', task.done && 'done', snapshot && snapshot.isDragging && 'dragging')}
      onClick={() => setOpenTask({ projectId: project.id, taskId: task.id })}
    >
      {provided && !readOnly && <span className="grip" {...provided.dragHandleProps} onClick={(e) => e.stopPropagation()}><GripVertical size={16} /></span>}
      <TaskCheck task={task} onToggle={() => toggle(project, task)} disabled={readOnly} />
      <div className="task-main">
        <div className="task-title">{task.title}</div>
        {task.description && <div className="task-desc">{task.description.split('\n')[0]}</div>}
        <div className="task-meta"><Meta task={task} project={project} showProject={showProject} view={view} /></div>
      </div>
      {!readOnly && (
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn sm" title="Fälligkeit" onClick={duePop.open}><Calendar size={15} /></button>
          <button className="icon-btn sm" title="Priorität" onClick={prioPop.open}><Flag size={15} /></button>
        </div>
      )}
      {duePop.anchor && <DuePopover anchor={duePop.anchor} onClose={duePop.close} due={task.due} time={task.time} repeat={task.repeat} onChange={update} />}
      {prioPop.anchor && <PriorityPopover anchor={prioPop.anchor} onClose={prioPop.close} value={task.priority} onChange={(p) => update({ priority: p })} />}
    </div>
  );
}

/**
 * Eingabe für neue Aufgaben mit Erkennung von Datum, Priorität, #Projekt und
 * @Label. Wird inline in Listen, in «Heute»/«Demnächst» und als Schnell-
 * Erfassung (Q) verwendet.
 */
export function TaskComposer({ projectId, sectionId, defaultDue = null, onClose, showProjectPicker = false, compact = false, keepOpen = true, initial = null }) {
  const { view, op, toast, api, activeWs, ui } = useApp();
  const [title, setTitle] = useState(initial && initial.title ? initial.title : '');
  const [desc, setDesc] = useState(initial && initial.description ? initial.description : '');
  const [attach, setAttach] = useState(initial && initial.file ? initial.file : null);
  const [due, setDue] = useState(defaultDue);
  const [time, setTime] = useState(null);
  const [repeat, setRepeat] = useState(null);
  const [priority, setPriority] = useState(4);
  const [labelIds, setLabelIds] = useState([]);
  const [pid, setPid] = useState(projectId || (inboxOf(view) || {}).id);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const duePop = usePop();
  const prioPop = usePop();
  const labelPop = usePop();

  const projects = useMemo(() => [inboxOf(view), ...sortedProjects(view)].filter(Boolean).filter((p) => !p.archived), [view]);
  // Betreff einer E-Mail nicht umdeuten («… bis Freitag» bleibt im Titel) – Datum setzt man per Knopf.
  const literal = !!(initial && initial.literal);
  const parsed = useMemo(() => (literal
    ? { title: title.replace(/\s+/g, ' ').trim(), due: null, time: null, priority: null, projectId: null, labelIds: [], repeat: null, tokens: [] }
    : parseQuickAdd(title, { projects: showProjectPicker ? projects : [], labels: Object.values(view.labels) })), [title, projects, view.labels, showProjectPicker, literal]);

  const effective = {
    due: parsed.due || due,
    time: parsed.time || time,
    repeat: parsed.repeat || repeat,
    priority: parsed.priority || priority,
    projectId: parsed.projectId || pid,
    labels: [...new Set([...labelIds, ...parsed.labelIds])],
  };
  const project = view.projects[effective.projectId];

  const submit = async () => {
    const t = parsed.title;
    if (!t || busy || !project) return;
    setBusy(true);
    try {
      const created = await op({
        type: 'task.create',
        projectId: project.id,
        ...(sectionId && project.id === projectId ? { sectionId } : {}),
        title: t,
        ...(desc.trim() ? { description: desc.trim() } : {}),
        priority: effective.priority,
        due: effective.due,
        time: effective.time,
        repeat: effective.repeat,
        labels: effective.labels,
      });
      if (attach && created && created.id) {
        try {
          const up = await uploadFile(api, activeWs, attach, ui);
          await op({ type: 'attachment.add', projectId: project.id, taskId: created.id, blob: up.blob, name: up.name, size: up.size, mime: up.mime });
        } catch (e) { toast(`Anhang: ${e.message}`, 'error'); }
      }
      if (showProjectPicker) toast(`Aufgabe zu «${project.inbox ? 'Eingang' : project.title}» hinzugefügt`, 'success');
      setTitle(''); setDesc(''); setLabelIds([]); setPriority(4); setDue(defaultDue); setTime(null); setRepeat(null); setAttach(null);
      if (!keepOpen) onClose && onClose();
      else inputRef.current && inputRef.current.focus();
    } catch { /* Toast zeigt Fehler */ } finally {
      setBusy(false);
    }
  };

  return (
    <div className="composer" onClick={(e) => e.stopPropagation()}>
      <input
        ref={inputRef}
        className="c-title"
        autoFocus
        placeholder="z. B. Offerte senden morgen 14:00 p1 @Kunde"
        value={title}
        maxLength={300}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); }
        }}
      />
      {!compact && (desc.includes('\n')
        ? <textarea className="c-desc" rows={4} placeholder="Beschreibung" value={desc} onChange={(e) => setDesc(e.target.value)} />
        : <input className="c-desc" placeholder="Beschreibung" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />)}
      {attach && (
        <div className="tokens"><span className="chip"><Mail size={12} />{attach.name} wird angehängt
          <button className="chip-x" title="Nicht anhängen" onClick={() => setAttach(null)}>×</button></span></div>
      )}
      {parsed.tokens.length > 0 && (
        <div className="tokens">
          {parsed.tokens.map((tk, i) => (
            <span key={i} className="chip gold">
              {tk.type === 'due' && <Calendar size={12} />}
              {tk.type === 'priority' && <Flag size={12} />}
              {tk.type === 'project' && <Hash size={12} />}
              {tk.type === 'label' && <Tag size={12} />}
              {tk.type === 'repeat' && <Repeat size={12} />}
              {tk.label}
            </span>
          ))}
        </div>
      )}
      <div className="c-foot">
        <button className="btn sm" onClick={duePop.open}>
          <Calendar size={14} />{effective.due ? formatDue(effective.due, effective.time) : 'Datum'}
          {effective.repeat && <Repeat size={12} />}
        </button>
        <button className="btn sm" onClick={prioPop.open} style={effective.priority < 4 ? { color: PRIORITY[effective.priority].color } : undefined}>
          <Flag size={14} fill={effective.priority < 4 ? PRIORITY[effective.priority].color : 'none'} />{PRIORITY[effective.priority].short}
        </button>
        <button className="btn sm" onClick={labelPop.open}><Tag size={14} />{effective.labels.length ? effective.labels.length : 'Labels'}</button>
        <span className="spacer" />
        {showProjectPicker && (
          <select className="select" style={{ width: 190, height: 30, padding: '0 28px 0 8px' }} value={effective.projectId} onChange={(e) => setPid(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.inbox ? 'Eingang' : p.title}</option>)}
          </select>
        )}
        {onClose && <button className="btn sm ghost" onClick={onClose}>Abbrechen</button>}
        <button className="btn sm primary" disabled={!parsed.title || busy} onClick={submit}>Hinzufügen</button>
      </div>
      {duePop.anchor && (
        <DuePopover anchor={duePop.anchor} onClose={duePop.close} due={effective.due} time={effective.time} repeat={effective.repeat}
          onChange={(p) => { if ('due' in p) setDue(p.due); if ('time' in p) setTime(p.time); if ('repeat' in p) setRepeat(p.repeat); }} />
      )}
      {prioPop.anchor && <PriorityPopover anchor={prioPop.anchor} onClose={prioPop.close} value={effective.priority} onChange={setPriority} />}
      {labelPop.anchor && (
        <LabelPopover anchor={labelPop.anchor} onClose={labelPop.close} value={labelIds} onChange={setLabelIds} labels={view.labels}
          canCreate onCreate={async (name, color) => (await op({ type: 'label.create', name, color })).id} />
      )}
    </div>
  );
}

/** Echte Position berechnen, wenn gefilterte/ausgeblendete Aufgaben existieren. */
export function realDropIndex(section, visibleIds, draggedId, destIndex) {
  const without = section.taskIds.filter((id) => id !== draggedId);
  const visible = visibleIds.filter((id) => id !== draggedId);
  if (destIndex >= visible.length) {
    if (!visible.length) return without.length;
    return without.indexOf(visible[visible.length - 1]) + 1;
  }
  return without.indexOf(visible[destIndex]);
}

export function moveTaskLocal(project, taskId, toSectionId, toIndex) {
  for (const s of project.sections) {
    const i = s.taskIds.indexOf(taskId);
    if (i >= 0) s.taskIds.splice(i, 1);
  }
  const target = project.sections.find((s) => s.id === toSectionId);
  target.taskIds.splice(toIndex, 0, taskId);
}
