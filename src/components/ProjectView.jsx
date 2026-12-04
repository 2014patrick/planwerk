import { useMemo, useState } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import {
  Star, KanbanSquare, List, Filter, Users, MoreHorizontal, Plus, Trash2, Archive, Palette, Image as ImageIcon,
  Activity, Pencil, X, ChevronDown, ChevronRight, Lock, Globe2, UserCheck, Eye, EyeOff, Inbox, Hash, ArchiveRestore,
  RotateCcw, LayoutTemplate,
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { Popover, MenuItem, Modal, Avatar, Swatches, usePop, Empty } from './ui.jsx';
import { TaskCard, TaskRow, TaskComposer, realDropIndex, moveTaskLocal } from './TaskBits.jsx';
import { COLORS, BACKGROUNDS, ROLE_LABELS, relTime, todayStr, addDays, memberMap, cls, inkOn } from '../util.js';

function useFilter() {
  const [f, setF] = useState({ labels: [], members: [], due: null });
  const active = f.labels.length + f.members.length + (f.due ? 1 : 0);
  const match = (t) => {
    if (f.labels.length && !f.labels.some((l) => t.labels.includes(l))) return false;
    if (f.members.length && !f.members.some((m) => t.assignees.includes(m))) return false;
    if (f.due) {
      const today = todayStr();
      if (f.due === 'none' && t.due) return false;
      if (f.due === 'overdue' && !(t.due && t.due < today && !t.done)) return false;
      if (f.due === 'today' && t.due !== today) return false;
      if (f.due === 'week' && !(t.due && t.due >= today && t.due <= addDays(today, 7))) return false;
    }
    return true;
  };
  return { f, setF, active, match };
}

export default function ProjectView({ projectId }) {
  const { view, op, readOnly, setRoute, confirm, activeWs, ui, setUi } = useApp();
  const project = view && view.projects[projectId];
  const [editTitle, setEditTitle] = useState(null);
  const [share, setShare] = useState(false);
  const [activity, setActivity] = useState(false);
  const [trash, setTrash] = useState(false);
  const [saveTpl, setSaveTpl] = useState(false);
  const filterPop = usePop();
  const menuPop = usePop();
  const filter = useFilter();
  const hideDone = ui.hideDone !== false;

  if (!project) {
    return <Empty icon={KanbanSquare} title="Projekt nicht gefunden">Es wurde gelöscht oder ist nicht mehr freigegeben.</Empty>;
  }
  const board = project.view === 'board';
  const isOwner = view.me.role === 'owner';
  const members = memberMap(view);
  const canSee = view.members.filter((m) => m.role === 'owner' || project.access.mode === 'all' || (project.access.mode === 'selected' && project.access.devices.includes(m.id)));
  const update = (patch) => op({ type: 'project.update', projectId: project.id, patch });
  const saveTitle = async () => {
    const t = (editTitle || '').trim();
    setEditTitle(null);
    if (t && t !== project.title) await update({ title: t }).catch(() => {});
  };

  return (
    <div className="board-wrap">
      {board && <div className={cls('board-bg', `bg-${project.background}`)} />}
      <div className={cls('page-head drag', board && 'transparent')}>
        <div className="page-title">
          {project.inbox ? <Inbox size={20} color="var(--gold-text)" /> : <Hash size={20} color={COLORS[project.color]} />}
          {editTitle !== null ? (
            <input className="title-edit no-drag" autoFocus value={editTitle} maxLength={120} onChange={(e) => setEditTitle(e.target.value)} onBlur={saveTitle}
              onKeyDown={(e) => { if (e.key === 'Enter') saveTitle(); if (e.key === 'Escape') setEditTitle(null); }} />
          ) : (
            <button className="title-btn" disabled={readOnly || project.inbox} onClick={() => setEditTitle(project.title)}>{project.title}</button>
          )}
          {!project.inbox && (
            <button className={cls('icon-btn', project.favorite && 'on')} title="Favorit" disabled={readOnly} onClick={() => update({ favorite: !project.favorite })}>
              <Star size={17} fill={project.favorite ? 'var(--gold)' : 'none'} />
            </button>
          )}
          {project.archived && <span className="chip">Archiviert</span>}
        </div>
        <div className="head-actions">
          {canSee.length > 1 && <span className="avatars" style={{ marginRight: 6 }}>{canSee.slice(0, 5).map((m) => <Avatar key={m.id} member={m} size="sm" />)}</span>}
          <div className="seg">
            <button className={cls(board && 'on')} onClick={() => !readOnly && update({ view: 'board' })} disabled={readOnly}><KanbanSquare size={14} />Board</button>
            <button className={cls(!board && 'on')} onClick={() => !readOnly && update({ view: 'list' })} disabled={readOnly}><List size={14} />Liste</button>
          </div>
          <button className={cls('btn ghost sm', filter.active && 'on')} onClick={filterPop.open}>
            <Filter size={15} />Filter{filter.active ? ` (${filter.active})` : ''}
          </button>
          <button className="icon-btn" title={hideDone ? 'Erledigte anzeigen' : 'Erledigte ausblenden'} onClick={() => setUi({ hideDone: !hideDone })}>
            {hideDone ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          {isOwner && activeWs === 'local' && !project.inbox && (
            <button className="btn sm" onClick={() => setShare(true)}>
              {project.access.mode === 'private' ? <Lock size={14} /> : <Users size={14} />}
              {project.access.mode === 'private' ? 'Privat' : 'Freigegeben'}
            </button>
          )}
          <button className="icon-btn" onClick={menuPop.open} title="Mehr"><MoreHorizontal size={18} /></button>
        </div>
      </div>

      {project.archived && (
        <div className="archived-banner">
          <Archive size={15} />
          <span style={{ flex: 1 }}>Dieses Projekt ist archiviert. Es erscheint nicht in «Heute», «Demnächst» und der Seitenleiste.</span>
          {!readOnly && <button className="btn sm" onClick={() => update({ archived: false }).catch(() => {})}><ArchiveRestore size={14} />Wiederherstellen</button>}
        </div>
      )}

      {filter.active > 0 && (
        <div className="filter-bar" style={board ? undefined : { paddingTop: 10 }}>
          {filter.f.labels.map((l) => view.labels[l] && <span key={l} className="chip label" style={{ background: COLORS[view.labels[l].color], color: inkOn(COLORS[view.labels[l].color]) }}>{view.labels[l].name}</span>)}
          {filter.f.members.map((m) => members[m] && <span key={m} className="chip">{members[m].name}</span>)}
          {filter.f.due && <span className="chip">{{ overdue: 'Überfällig', today: 'Heute', week: 'Nächste 7 Tage', none: 'Ohne Datum' }[filter.f.due]}</span>}
          <button className="btn ghost sm" onClick={() => filter.setF({ labels: [], members: [], due: null })}><X size={14} />Zurücksetzen</button>
        </div>
      )}

      {board
        ? <BoardView project={project} match={filter.match} hideDone={hideDone} />
        : <div className="main-body"><ListView project={project} match={filter.match} hideDone={hideDone} /></div>}

      {filterPop.anchor && (
        <Popover anchor={filterPop.anchor} onClose={filterPop.close} width={270} align="right">
          <div className="pop-title">Fälligkeit</div>
          {[['overdue', 'Überfällig'], ['today', 'Heute'], ['week', 'Nächste 7 Tage'], ['none', 'Ohne Datum']].map(([k, l]) => (
            <MenuItem key={k} icon={null} checked={filter.f.due === k} onClick={() => filter.setF({ ...filter.f, due: filter.f.due === k ? null : k })}>{l}</MenuItem>
          ))}
          <div className="menu-sep" />
          <div className="pop-title">Labels</div>
          {Object.values(view.labels).map((l) => (
            <MenuItem key={l.id} icon={() => <span className="dot" style={{ background: COLORS[l.color] }} />} checked={filter.f.labels.includes(l.id)}
              onClick={() => filter.setF({ ...filter.f, labels: filter.f.labels.includes(l.id) ? filter.f.labels.filter((x) => x !== l.id) : [...filter.f.labels, l.id] })}>{l.name}</MenuItem>
          ))}
          <div className="menu-sep" />
          <div className="pop-title">Mitglieder</div>
          {view.members.map((m) => (
            <MenuItem key={m.id} icon={() => <Avatar member={m} size="sm" />} checked={filter.f.members.includes(m.id)}
              onClick={() => filter.setF({ ...filter.f, members: filter.f.members.includes(m.id) ? filter.f.members.filter((x) => x !== m.id) : [...filter.f.members, m.id] })}>{m.name}</MenuItem>
          ))}
        </Popover>
      )}

      {menuPop.anchor && (
        <ProjectMenu project={project} anchor={menuPop.anchor} onClose={menuPop.close} onActivity={() => setActivity(true)}
          onTrash={() => setTrash(true)} onSaveTemplate={() => setSaveTpl(true)}
          onDelete={async () => {
            menuPop.close();
            const ok = await confirm({ title: 'Projekt löschen?', message: `«${project.title}» mit allen ${Object.keys(project.tasks).length} Aufgaben wird endgültig gelöscht. Tipp: «Archivieren» blendet es nur aus.`, confirmLabel: 'Endgültig löschen', danger: true });
            if (ok) { await op({ type: 'project.delete', projectId: project.id }); setRoute({ type: 'today' }); }
          }} />
      )}
      {share && <ShareDialog kind="project" item={project} onClose={() => setShare(false)} />}
      {activity && <ActivityDrawer project={project} onClose={() => setActivity(false)} />}
      {trash && <TrashDrawer project={project} onClose={() => setTrash(false)} />}
      {saveTpl && <SaveTemplateModal project={project} onClose={() => setSaveTpl(false)} />}
    </div>
  );
}

function ProjectMenu({ project, anchor, onClose, onActivity, onDelete, onTrash, onSaveTemplate }) {
  const { op, readOnly, view } = useApp();
  const [mode, setMode] = useState(null);
  const update = (patch) => op({ type: 'project.update', projectId: project.id, patch });
  const canDelete = !project.inbox && (view.me.role === 'owner' || project.createdBy === view.me.id);
  return (
    <Popover anchor={anchor} onClose={onClose} width={280} align="right">
      {mode === 'color' && (<><div className="pop-title">Farbe</div><div style={{ padding: 8 }}><Swatches value={project.color} onChange={(c) => update({ color: c })} /></div></>)}
      {mode === 'bg' && (
        <>
          <div className="pop-title">Hintergrund</div>
          <div className="swatches" style={{ padding: 8 }}>
            {Object.entries(BACKGROUNDS).map(([k, name]) => (
              <button key={k} className={cls('swatch', `bg-${k}`, project.background === k && 'on')} style={{ width: 70, height: 44 }} title={name} onClick={() => update({ background: k })} />
            ))}
          </div>
        </>
      )}
      {!mode && (
        <>
          <MenuItem icon={Activity} onClick={() => { onClose(); onActivity(); }}>Aktivität</MenuItem>
          <MenuItem icon={Trash2} onClick={() => { onClose(); onTrash(); }}>Gelöschte Aufgaben{project.trash && project.trash.length ? ` (${project.trash.length})` : ''}</MenuItem>
          {!readOnly && !project.inbox && <MenuItem icon={LayoutTemplate} onClick={() => { onClose(); onSaveTemplate(); }}>Als Vorlage speichern…</MenuItem>}
          {!readOnly && !project.inbox && <MenuItem icon={Palette} onClick={() => setMode('color')}>Farbe ändern</MenuItem>}
          {!readOnly && <MenuItem icon={ImageIcon} onClick={() => setMode('bg')}>Hintergrund ändern</MenuItem>}
          {!readOnly && !project.inbox && (
            <MenuItem icon={project.archived ? ArchiveRestore : Archive} onClick={() => { update({ archived: !project.archived }); onClose(); }}>
              {project.archived ? 'Wiederherstellen' : 'Archivieren'}
            </MenuItem>
          )}
          {canDelete && !readOnly && (<><div className="menu-sep" /><MenuItem icon={Trash2} danger onClick={onDelete}>Projekt löschen</MenuItem></>)}
        </>
      )}
    </Popover>
  );
}

// ------------------------------------------------------------------ Board --
function BoardView({ project, match, hideDone }) {
  const { readOnly, optimistic, op } = useApp();
  const [composer, setComposer] = useState(null);
  const [addingList, setAddingList] = useState(false);
  const [listTitle, setListTitle] = useState('');

  const visible = (s) => s.taskIds.filter((id) => {
    const t = project.tasks[id];
    return t && match(t) && !(hideDone && t.done);
  });

  const onDragEnd = (r) => {
    if (!r.destination || readOnly) return;
    if (r.type === 'LIST') {
      if (r.source.index === r.destination.index) return;
      optimistic(project.id, (p) => {
        const [s] = p.sections.splice(r.source.index, 1);
        p.sections.splice(r.destination.index, 0, s);
      }, { type: 'section.move', projectId: project.id, sectionId: r.draggableId, toIndex: r.destination.index }).catch(() => {});
      return;
    }
    const to = project.sections.find((s) => s.id === r.destination.droppableId);
    const idx = realDropIndex(to, visible(to), r.draggableId, r.destination.index);
    const from = project.sections.find((s) => s.taskIds.includes(r.draggableId));
    if (from === to && from.taskIds.indexOf(r.draggableId) === idx) return;
    optimistic(project.id, (p) => moveTaskLocal(p, r.draggableId, to.id, idx),
      { type: 'task.move', projectId: project.id, taskId: r.draggableId, toSectionId: to.id, toIndex: idx }).catch(() => {});
  };

  const addList = async () => {
    const t = listTitle.trim();
    if (!t) return;
    await op({ type: 'section.create', projectId: project.id, title: t }).catch(() => {});
    setListTitle('');
  };

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <Droppable droppableId="board" direction="horizontal" type="LIST">
        {(prov) => (
          <div className="board" ref={prov.innerRef} {...prov.droppableProps}>
            {project.sections.map((s, i) => (
              <Draggable key={s.id} draggableId={s.id} index={i} isDragDisabled={readOnly}>
                {(p, snap) => (
                  <BoardList project={project} section={s} provided={p} snapshot={snap} ids={visible(s)}
                    composer={composer === s.id} setComposer={setComposer} />
                )}
              </Draggable>
            ))}
            {prov.placeholder}
            {!readOnly && (addingList ? (
              <div className="add-list-form">
                <input className="input" autoFocus placeholder="Name der Liste" value={listTitle} maxLength={120} onChange={(e) => setListTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addList(); if (e.key === 'Escape') setAddingList(false); }} />
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn sm primary" onClick={addList}>Liste hinzufügen</button>
                  <button className="icon-btn" onClick={() => setAddingList(false)}><X size={16} /></button>
                </div>
              </div>
            ) : (
              <button className="add-list" onClick={() => setAddingList(true)}><Plus size={16} />Weitere Liste hinzufügen</button>
            ))}
          </div>
        )}
      </Droppable>
    </DragDropContext>
  );
}

function BoardList({ project, section, provided, snapshot, ids, composer, setComposer }) {
  const { readOnly, op, confirm } = useApp();
  const [edit, setEdit] = useState(null);
  const [text, setText] = useState('');
  const menu = usePop();
  const save = async () => {
    const t = (edit || '').trim();
    setEdit(null);
    if (t !== section.title) await op({ type: 'section.update', projectId: project.id, sectionId: section.id, patch: { title: t } }).catch(() => {});
  };
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    await op({ type: 'task.create', projectId: project.id, sectionId: section.id, title: t }).catch(() => {});
  };
  return (
    <div ref={provided.innerRef} {...provided.draggableProps} className={cls('list', snapshot.isDragging && 'dragging')}>
      <div className="list-head" {...provided.dragHandleProps}>
        <div className="list-title" onClick={() => !readOnly && setEdit(section.title)}>
          {edit !== null ? (
            <input autoFocus value={edit} maxLength={120} onChange={(e) => setEdit(e.target.value)} onBlur={save} onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(null); }} />
          ) : (section.title || 'Aufgaben')}
        </div>
        <span className="list-count">{ids.length}</span>
        {!readOnly && <button className="icon-btn sm" onClick={menu.open}><MoreHorizontal size={16} /></button>}
      </div>
      <Droppable droppableId={section.id} type="CARD">
        {(dp, ds) => (
          <div className={cls('list-cards', ds.isDraggingOver && 'over')} ref={dp.innerRef} {...dp.droppableProps}>
            {ids.map((id, idx) => (
              <Draggable key={id} draggableId={id} index={idx} isDragDisabled={readOnly}>
                {(p, snap) => <TaskCard task={project.tasks[id]} project={project} provided={p} snapshot={snap} />}
              </Draggable>
            ))}
            {dp.placeholder}
            {composer && (
              <div className="card-composer">
                <textarea autoFocus placeholder="Titel der Karte eingeben…" value={text} maxLength={300} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); add(); }
                    if (e.key === 'Escape') setComposer(null);
                  }} />
                <div className="row">
                  <button className="btn sm primary" onClick={add}>Karte hinzufügen</button>
                  <button className="icon-btn" onClick={() => setComposer(null)}><X size={16} /></button>
                </div>
              </div>
            )}
          </div>
        )}
      </Droppable>
      {!readOnly && !composer && (
        <div className="list-foot"><button className="add-card-btn" onClick={() => setComposer(section.id)}><Plus size={16} />Karte hinzufügen</button></div>
      )}
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={230}>
          <MenuItem icon={Plus} onClick={() => { setComposer(section.id); menu.close(); }}>Karte hinzufügen</MenuItem>
          <MenuItem icon={Pencil} onClick={() => { setEdit(section.title); menu.close(); }}>Umbenennen</MenuItem>
          <div className="menu-sep" />
          <MenuItem icon={Trash2} danger onClick={async () => {
            menu.close();
            const ok = await confirm({ title: 'Liste löschen?', message: `«${section.title || 'Aufgaben'}» wird gelöscht. ${section.taskIds.length ? `Die ${section.taskIds.length} Karte(n) landen im Papierkorb des Projekts.` : ''}`, confirmLabel: 'Löschen', danger: true });
            if (ok) op({ type: 'section.delete', projectId: project.id, sectionId: section.id }).catch(() => {});
          }}>Liste löschen</MenuItem>
        </Popover>
      )}
    </div>
  );
}

// ------------------------------------------------------------- Liste --
function ListView({ project, match, hideDone }) {
  const { readOnly, optimistic, op } = useApp();
  const [adding, setAdding] = useState(null);
  const [collapsed, setCollapsed] = useState({});
  const [newSection, setNewSection] = useState(null);

  const visible = (s) => s.taskIds.filter((id) => {
    const t = project.tasks[id];
    return t && match(t) && !(hideDone && t.done);
  });
  const onDragEnd = (r) => {
    if (!r.destination || readOnly) return;
    const to = project.sections.find((s) => s.id === r.destination.droppableId);
    const idx = realDropIndex(to, visible(to), r.draggableId, r.destination.index);
    const from = project.sections.find((s) => s.taskIds.includes(r.draggableId));
    if (from === to && from.taskIds.indexOf(r.draggableId) === idx) return;
    optimistic(project.id, (p) => moveTaskLocal(p, r.draggableId, to.id, idx),
      { type: 'task.move', projectId: project.id, taskId: r.draggableId, toSectionId: to.id, toIndex: idx }).catch(() => {});
  };
  const total = project.sections.reduce((n, s) => n + visible(s).length, 0);
  const doneCount = Object.values(project.tasks).filter((t) => t.done).length;

  return (
    <div className="list-view">
      <DragDropContext onDragEnd={onDragEnd}>
        {project.sections.map((s) => {
          const ids = visible(s);
          const showHead = project.sections.length > 1 || s.title;
          return (
            <div key={s.id} className="lv-section">
              {showHead && (
                <SectionHead project={project} section={s} count={ids.length} collapsed={collapsed[s.id]} toggle={() => setCollapsed({ ...collapsed, [s.id]: !collapsed[s.id] })} />
              )}
              {!collapsed[s.id] && (
                <Droppable droppableId={s.id} type="CARD">
                  {(dp) => (
                    <div ref={dp.innerRef} {...dp.droppableProps} style={{ minHeight: 4 }}>
                      {ids.map((id, idx) => (
                        <Draggable key={id} draggableId={id} index={idx} isDragDisabled={readOnly}>
                          {(p, snap) => <TaskRow task={project.tasks[id]} project={project} provided={p} snapshot={snap} />}
                        </Draggable>
                      ))}
                      {dp.placeholder}
                    </div>
                  )}
                </Droppable>
              )}
              {!readOnly && !collapsed[s.id] && (adding === s.id
                ? <TaskComposer projectId={project.id} sectionId={s.id} onClose={() => setAdding(null)} />
                : <button className="inline-add" onClick={() => setAdding(s.id)}><span className="plus"><Plus size={15} /></span>Aufgabe hinzufügen</button>)}
            </div>
          );
        })}
      </DragDropContext>
      {!readOnly && (newSection !== null ? (
        <div className="composer">
          <input className="c-title" autoFocus placeholder="Name des Abschnitts" value={newSection} maxLength={120} onChange={(e) => setNewSection(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && newSection.trim()) { await op({ type: 'section.create', projectId: project.id, title: newSection.trim() }).catch(() => {}); setNewSection(null); }
              if (e.key === 'Escape') setNewSection(null);
            }} />
          <div className="c-foot"><span className="spacer" /><button className="btn sm ghost" onClick={() => setNewSection(null)}>Abbrechen</button>
            <button className="btn sm primary" onClick={async () => { if (newSection.trim()) { await op({ type: 'section.create', projectId: project.id, title: newSection.trim() }).catch(() => {}); setNewSection(null); } }}>Abschnitt hinzufügen</button></div>
        </div>
      ) : (
        <button className="inline-add" style={{ marginTop: 8 }} onClick={() => setNewSection('')}><span className="plus"><Plus size={15} /></span>Abschnitt hinzufügen</button>
      ))}
      {total === 0 && project.sections.length <= 1 && (
        <Empty icon={project.inbox ? Inbox : List} title={project.inbox ? 'Dein Eingang ist leer' : 'Noch keine Aufgaben'}>
          {project.inbox ? 'Alles Erfasste ohne Projekt landet hier. Drücke Q für die Schnell-Erfassung.' : 'Füge oben deine erste Aufgabe hinzu.'}
          {hideDone && doneCount > 0 && <div style={{ marginTop: 6 }}>{doneCount} erledigte Aufgabe(n) ausgeblendet.</div>}
        </Empty>
      )}
    </div>
  );
}

function SectionHead({ project, section, count, collapsed, toggle }) {
  const { readOnly, op, confirm } = useApp();
  const [edit, setEdit] = useState(null);
  const menu = usePop();
  const save = async () => {
    const t = (edit || '').trim();
    setEdit(null);
    if (t !== section.title) await op({ type: 'section.update', projectId: project.id, sectionId: section.id, patch: { title: t } }).catch(() => {});
  };
  return (
    <div className="lv-section-head">
      <button className="icon-btn sm" onClick={toggle}>{collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}</button>
      {edit !== null ? (
        <input className="input" style={{ height: 30 }} autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(null); }} />
      ) : (
        <h3 onDoubleClick={() => !readOnly && setEdit(section.title)}>{section.title || 'Ohne Abschnitt'} <span className="count">{count}</span></h3>
      )}
      {!readOnly && <button className="icon-btn sm" onClick={menu.open}><MoreHorizontal size={16} /></button>}
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={220} align="right">
          <MenuItem icon={Pencil} onClick={() => { setEdit(section.title); menu.close(); }}>Umbenennen</MenuItem>
          <MenuItem icon={Trash2} danger onClick={async () => {
            menu.close();
            const ok = await confirm({ title: 'Abschnitt löschen?', message: `«${section.title || 'Ohne Abschnitt'}» wird gelöscht. ${section.taskIds.length ? `Die ${section.taskIds.length} Aufgabe(n) landen im Papierkorb des Projekts.` : ''}`, confirmLabel: 'Löschen', danger: true });
            if (ok) op({ type: 'section.delete', projectId: project.id, sectionId: section.id }).catch(() => {});
          }}>Abschnitt löschen</MenuItem>
        </Popover>
      )}
    </div>
  );
}

// ---------------------------------------------------------- Freigabe --
export function ShareDialog({ kind, item, onClose }) {
  const { op, hostStatus, setRoute } = useApp();
  const [mode, setMode] = useState(item.access.mode);
  const [devices, setDevices] = useState(item.access.devices);
  const list = hostStatus ? hostStatus.devices : [];
  const save = async () => {
    await op({ type: kind === 'project' ? 'project.setAccess' : 'notebook.setAccess', [kind === 'project' ? 'projectId' : 'notebookId']: item.id, access: { mode, devices } }).catch(() => {});
    onClose();
  };
  const opt = (m, Icon, title, text) => (
    <button className={cls('side-btn')} style={{ padding: 12, marginBottom: 8, borderColor: mode === m ? 'var(--gold-text)' : undefined, background: mode === m ? 'var(--gold-soft)' : undefined }} onClick={() => setMode(m)}>
      <Icon size={18} color={mode === m ? 'var(--gold-text)' : undefined} />
      <span><b style={{ display: 'block', color: 'var(--text)' }}>{title}</b><span className="hint">{text}</span></span>
    </button>
  );
  return (
    <Modal title={`«${item.title}» freigeben`} onClose={onClose} footer={(
      <><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" onClick={save}>Speichern</button></>
    )}>
      <div className="modal-body">
        {opt('private', Lock, 'Privat', 'Nur auf diesem Gerät sichtbar.')}
        {opt('all', Globe2, 'Alle verbundenen Geräte', 'Jedes gekoppelte Gerät sieht und bearbeitet (je nach Rolle).')}
        {opt('selected', UserCheck, 'Ausgewählte Geräte', 'Nur die unten markierten Personen.')}
        {mode === 'selected' && (
          <div className="panel" style={{ padding: 10, marginTop: 4 }}>
            {list.length === 0 && <div className="hint">Noch keine Geräte gekoppelt. <a href="#" onClick={(e) => { e.preventDefault(); onClose(); setRoute({ type: 'settings', tab: 'team' }); }}>Jemanden einladen</a></div>}
            {list.map((d) => (
              <label key={d.id} className="row" style={{ padding: '6px 4px', cursor: 'pointer' }}>
                <input type="checkbox" checked={devices.includes(d.id)} onChange={(e) => setDevices(e.target.checked ? [...devices, d.id] : devices.filter((x) => x !== d.id))} style={{ accentColor: 'var(--gold)' }} />
                <Avatar member={{ name: d.userName, color: d.color }} size="sm" />
                <span style={{ flex: 1 }}>{d.userName} <span className="hint">· {d.name} · {ROLE_LABELS[d.role]}</span></span>
              </label>
            ))}
          </div>
        )}
        {kind === 'notebook' && <div className="hint" style={{ marginTop: 6 }}>Die Freigabe gilt für alle Notizen in diesem Notizbuch.</div>}
      </div>
    </Modal>
  );
}

function ActivityDrawer({ project, onClose }) {
  const { view } = useApp();
  const members = memberMap(view);
  return (
    <div className="drawer">
      <div className="drawer-head"><h3>Aktivität</h3><button className="icon-btn" onClick={onClose}><X size={18} /></button></div>
      <div className="drawer-body">
        {project.activity.length === 0 && <div className="hint">Noch keine Aktivität.</div>}
        {project.activity.map((a) => (
          <div key={a.id} className="activity">
            <Avatar member={members[a.by] || { name: a.byName || '?', color: 'grau' }} size="sm" />
            <div><b>{(members[a.by] || {}).name || a.byName}</b> {a.text}<small>{relTime(a.at)}</small></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TrashDrawer({ project, onClose }) {
  const { op, readOnly, view, confirm, toast } = useApp();
  const members = memberMap(view);
  const list = project.trash || [];
  return (
    <div className="drawer">
      <div className="drawer-head"><h3>Gelöschte Aufgaben</h3><button className="icon-btn" onClick={onClose}><X size={18} /></button></div>
      <div className="drawer-body">
        <div className="hint" style={{ marginBottom: 12 }}>Gelöschte Aufgaben bleiben 30 Tage hier und lassen sich mit allen Checklisten, Kommentaren und Anhängen zurückholen.</div>
        {list.length === 0 && <div className="hint">Der Papierkorb ist leer.</div>}
        {list.map((x) => (
          <div key={x.task.id} className="trash-item">
            <div style={{ flex: 1, minWidth: 0 }}>
              <b className="ellipsis">{x.task.title}</b>
              <div className="hint">gelöscht {relTime(x.deletedAt)} von {(members[x.deletedBy] || {}).name || x.deletedByName || '?'}</div>
            </div>
            {!readOnly && <button className="btn sm" onClick={() => op({ type: 'task.restore', projectId: project.id, taskId: x.task.id }).then(() => toast('Wiederhergestellt', 'success')).catch(() => {})}><RotateCcw size={14} />Zurückholen</button>}
            {!readOnly && <button className="icon-btn sm" title="Endgültig löschen" onClick={() => op({ type: 'task.purge', projectId: project.id, taskId: x.task.id }).catch(() => {})}><Trash2 size={14} /></button>}
          </div>
        ))}
        {list.length > 0 && !readOnly && (view.me.role === 'owner' || project.createdBy === view.me.id) && (
          <button className="btn danger sm" style={{ marginTop: 12 }} onClick={async () => {
            const ok = await confirm({ title: 'Papierkorb leeren?', message: `${list.length} Aufgabe(n) werden endgültig gelöscht.`, confirmLabel: 'Endgültig löschen', danger: true });
            if (ok) op({ type: 'trash.empty', projectId: project.id }).catch(() => {});
          }}><Trash2 size={14} />Papierkorb leeren</button>
        )}
      </div>
    </div>
  );
}

function SaveTemplateModal({ project, onClose }) {
  const { op, toast } = useApp();
  const [title, setTitle] = useState(project.title);
  const save = async () => {
    if (!title.trim()) return;
    try {
      await op({ type: 'template.save', projectId: project.id, title: title.trim() });
      toast('Vorlage gespeichert – sie erscheint bei «Neues Projekt».', 'success');
      onClose();
    } catch { /* Toast */ }
  };
  return (
    <Modal title="Als Vorlage speichern" onClose={onClose} footer={(
      <><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={!title.trim()} onClick={save}>Speichern</button></>
    )}>
      <div className="modal-body">
        <div className="field"><label>Name der Vorlage</label><input className="input" autoFocus value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} /></div>
        <div className="hint">Übernommen werden Listen, Karten mit Beschreibung, Priorität, Labels und Checklisten. Nicht übernommen: Termine, Zuständige, Kommentare und Anhänge.</div>
      </div>
    </Modal>
  );
}
