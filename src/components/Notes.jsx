import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Placeholder } from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import {
  Plus, Search, Pin, PinOff, Trash2, RotateCcw, NotebookText, BookOpen, Bold, Italic, Underline as UIcon, Strikethrough,
  Highlighter, Code, Heading1, Heading2, Heading3, List, ListOrdered, ListChecks, Quote, SquareCode, Minus, Link2,
  ImagePlus, Undo2, Redo2, MoreHorizontal, Users, Lock, Pencil, X, FileText, RefreshCw, Hash,
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { Empty, Popover, MenuItem, usePop, Swatches } from './ui.jsx';
import { ShareDialog } from './ProjectView.jsx';
import { COLORS, relTime, dateTime, memberMap, fileToDataUrl, cls } from '../util.js';

const MAX_IMAGE = 3 * 1024 * 1024;

export default function NotesView() {
  const { view, route, setRoute, op, readOnly, confirm, activeWs } = useApp();
  const [q, setQ] = useState('');
  const [share, setShare] = useState(false);
  const nbMenu = usePop();
  const [renaming, setRenaming] = useState(null);
  const nbId = route.notebookId || 'all';
  const tag = route.tag || null;
  const notebook = view.notebooks[nbId] || null;
  const trash = nbId === 'trash';

  const notes = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Object.values(view.notes)
      .filter((n) => (trash ? n.trashed : !n.trashed))
      .filter((n) => nbId === 'all' || trash || n.notebookId === nbId)
      .filter((n) => !tag || n.tags.includes(tag))
      .filter((n) => !s || n.title.toLowerCase().includes(s) || n.text.toLowerCase().includes(s) || n.tags.some((t) => t.toLowerCase().includes(s)))
      .sort((a, b) => (b.pinned - a.pinned) || b.updatedAt - a.updatedAt);
  }, [view.notes, nbId, trash, tag, q]);

  const selected = route.noteId && view.notes[route.noteId] ? view.notes[route.noteId] : null;
  useEffect(() => {
    if (!selected && notes[0]) setRoute({ ...route, noteId: notes[0].id });
  }, [selected, notes[0] && notes[0].id]); // eslint-disable-line

  const newNote = async () => {
    let target = notebook ? notebook.id : null;
    if (!target) {
      const first = Object.values(view.notebooks).sort((a, b) => a.createdAt - b.createdAt)[0];
      target = first ? first.id : (await op({ type: 'notebook.create', title: 'Notizen' })).id;
    }
    const r = await op({ type: 'note.create', notebookId: target, ...(tag ? { tags: [tag] } : {}) });
    setRoute({ type: 'notes', notebookId: nbId === 'trash' ? target : nbId, tag, noteId: r.id, focus: true });
  };

  const title = trash ? 'Papierkorb' : notebook ? notebook.title : tag ? `#${tag}` : 'Alle Notizen';
  const allTags = useMemo(() => {
    const c = {};
    for (const n of Object.values(view.notes)) if (!n.trashed) for (const t of n.tags) c[t] = (c[t] || 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [view.notes]);

  return (
    <div className="notes-layout">
      <div className="note-list">
        <div className="note-list-head drag">
          <h2>
            {trash ? <Trash2 size={18} color="var(--muted)" /> : notebook ? <NotebookText size={18} color={COLORS[notebook.color]} /> : <BookOpen size={18} color="var(--gold)" />}
            {renaming !== null ? (
              <input className="input" style={{ height: 30 }} autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)}
                onBlur={async () => { if (renaming.trim() && notebook) await op({ type: 'notebook.update', notebookId: notebook.id, patch: { title: renaming.trim() } }).catch(() => {}); setRenaming(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null); }} />
            ) : <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>}
            {notebook && !readOnly && <button className="icon-btn sm" onClick={nbMenu.open}><MoreHorizontal size={16} /></button>}
            {!trash && !readOnly && <button className="btn sm primary" onClick={newNote}><Plus size={14} />Notiz</button>}
          </h2>
          <div className="hint">{notes.length} Notiz{notes.length === 1 ? '' : 'en'}{notebook && activeWs === 'local' && notebook.access.mode !== 'private' ? ' · freigegeben' : ''}</div>
          <div className="note-search">
            <Search size={15} />
            <input className="input" placeholder="Notizen durchsuchen…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {!trash && allTags.length > 0 && (
            <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
              {allTags.map(([t]) => (
                <button key={t} className={cls('chip', tag === t && 'gold')} style={{ border: 0, cursor: 'pointer' }}
                  onClick={() => setRoute({ type: 'notes', notebookId: nbId, tag: tag === t ? null : t })}>#{t}</button>
              ))}
            </div>
          )}
        </div>
        <div className="note-items">
          {notes.map((n) => (
            <div key={n.id} className={cls('note-item', selected && selected.id === n.id && 'active')} onClick={() => setRoute({ ...route, noteId: n.id, focus: false })}>
              <h4>{n.pinned && <Pin size={13} color="var(--gold)" />}{n.title || 'Ohne Titel'}</h4>
              <p>{n.text || 'Leere Notiz'}</p>
              <div className="note-foot">
                <span>{relTime(n.updatedAt)}</span>
                {nbId === 'all' && view.notebooks[n.notebookId] && <span>· {view.notebooks[n.notebookId].title}</span>}
                {n.tags.slice(0, 3).map((t) => <span key={t}>#{t}</span>)}
              </div>
            </div>
          ))}
          {!notes.length && (
            <div style={{ padding: 30, textAlign: 'center' }} className="hint">
              {trash ? 'Der Papierkorb ist leer.' : q ? 'Keine Treffer.' : 'Noch keine Notizen.'}
            </div>
          )}
        </div>
      </div>
      {selected
        ? <NoteEditor key={selected.id} note={selected} autoFocus={route.focus} />
        : (
          <div className="note-editor">
            <div className="ne-head drag" />
            <Empty icon={FileText} title={trash ? 'Papierkorb' : 'Keine Notiz ausgewählt'}>
              {trash ? 'Gelöschte Notizen landen hier und können wiederhergestellt werden.' : !readOnly && <button className="btn primary" style={{ marginTop: 14 }} onClick={newNote}><Plus size={15} />Neue Notiz</button>}
            </Empty>
          </div>
        )}
      {nbMenu.anchor && notebook && (
        <Popover anchor={nbMenu.anchor} onClose={nbMenu.close} width={240}>
          <MenuItem icon={Pencil} onClick={() => { setRenaming(notebook.title); nbMenu.close(); }}>Umbenennen</MenuItem>
          <div className="pop-title">Farbe</div>
          <div style={{ padding: '0 8px 8px' }}><Swatches value={notebook.color} onChange={(c) => op({ type: 'notebook.update', notebookId: notebook.id, patch: { color: c } })} /></div>
          {view.me.role === 'owner' && activeWs === 'local' && <MenuItem icon={notebook.access.mode === 'private' ? Lock : Users} onClick={() => { setShare(true); nbMenu.close(); }}>Freigeben…</MenuItem>}
          {(view.me.role === 'owner' || notebook.createdBy === view.me.id) && (
            <>
              <div className="menu-sep" />
              <MenuItem icon={Trash2} danger onClick={async () => {
                nbMenu.close();
                const count = Object.values(view.notes).filter((n) => n.notebookId === notebook.id).length;
                const ok = await confirm({ title: 'Notizbuch löschen?', message: `«${notebook.title}» und ${count} Notiz(en) werden endgültig gelöscht.`, confirmLabel: 'Endgültig löschen', danger: true });
                if (ok) { await op({ type: 'notebook.delete', notebookId: notebook.id }).catch(() => {}); setRoute({ type: 'notes', notebookId: 'all' }); }
              }}>Notizbuch löschen</MenuItem>
            </>
          )}
        </Popover>
      )}
      {share && notebook && <ShareDialog kind="notebook" item={notebook} onClose={() => setShare(false)} />}
    </div>
  );
}

function NoteEditor({ note, autoFocus }) {
  const { view, op, readOnly, api, toast, confirm, setRoute, route } = useApp();
  const [title, setTitle] = useState(note.title);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveTimer = useRef(null);
  const pendingDoc = useRef(null);
  const knownRev = useRef(note.rev);
  const fileRef = useRef(null);
  const menu = usePop();
  const members = memberMap(view);
  const editable = !readOnly && !note.trashed;

  const flush = async () => {
    clearTimeout(saveTimer.current);
    const patch = pendingDoc.current;
    pendingDoc.current = null;
    if (!patch) return;
    setSaving(true);
    try {
      const r = await op({ type: 'note.update', noteId: note.id, patch }, { silent: false });
      if (r && r.rev) knownRev.current = r.rev;
    } catch { /* Toast */ } finally { setSaving(false); }
  };
  const queue = (patch) => {
    pendingDoc.current = { ...(pendingDoc.current || {}), ...patch };
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 650);
  };

  const insertImage = async (file, editorRef) => {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > MAX_IMAGE) { toast('Bilder dürfen max. 3 MB gross sein.', 'error'); return; }
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) { toast('Nur PNG, JPG, GIF oder WebP.', 'error'); return; }
    const src = await fileToDataUrl(file);
    editorRef.chain().focus().setImage({ src, alt: file.name }).run();
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['http', 'https', 'mailto'] }, heading: { levels: [1, 2, 3] } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight,
      Image.configure({ allowBase64: true }),
      Placeholder.configure({ placeholder: 'Schreib los … (Markdown-Kürzel wie «# », «- », «[] » funktionieren)' }),
    ],
    content: note.doc,
    editable,
    shouldRerenderOnTransaction: true,
    editorProps: {
      handleDOMEvents: {
        click: (_view, event) => {
          const a = event.target.closest && event.target.closest('a[href]');
          if (a && (event.ctrlKey || event.metaKey || !editable)) { event.preventDefault(); api.openExternal(a.getAttribute('href')); return true; }
          return false;
        },
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData ? event.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        files.forEach((f) => insertImage(f, editorRefHolder.current));
        return true;
      },
      handleDrop: (_view, event) => {
        const files = [...(event.dataTransfer ? event.dataTransfer.files : [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        event.preventDefault();
        files.forEach((f) => insertImage(f, editorRefHolder.current));
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => { if (editable) queue({ doc: ed.getJSON() }); },
  });
  const editorRefHolder = useRef(null);
  editorRefHolder.current = editor;

  useEffect(() => () => { flush(); }, []); // eslint-disable-line
  useEffect(() => { if (editor) editor.setEditable(editable); }, [editor, editable]);
  useEffect(() => {
    if (autoFocus && editor) setTimeout(() => document.querySelector('.ne-title') && document.querySelector('.ne-title').focus(), 30);
  }, [autoFocus, editor]);

  // Änderungen von anderen Geräten übernehmen
  useEffect(() => {
    if (!editor || note.rev <= knownRev.current) return;
    if (note.updatedBy === view.me.id) { knownRev.current = note.rev; return; }
    if (editor.isFocused || pendingDoc.current) { setRemoteChanged(true); return; }
    editor.commands.setContent(note.doc, { emitUpdate: false });
    setTitle(note.title);
    knownRev.current = note.rev;
  }, [note.rev]); // eslint-disable-line

  const applyRemote = () => {
    pendingDoc.current = null;
    editor.commands.setContent(note.doc, { emitUpdate: false });
    setTitle(note.title);
    knownRev.current = note.rev;
    setRemoteChanged(false);
  };

  const linkPop = usePop();
  const [linkText, setLinkText] = useState('');
  const openLink = (e) => {
    setLinkText(editor.getAttributes('link').href || '');
    linkPop.open(e);
  };
  const applyLink = () => {
    const url = linkText.trim();
    if (!url) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else {
      const href = /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    linkPop.close();
  };

  const [tagText, setTagText] = useState('');
  const addTag = () => {
    const t = tagText.trim().replace(/^#/, '');
    if (!t || note.tags.some((x) => x.toLowerCase() === t.toLowerCase())) { setTagText(''); return; }
    op({ type: 'note.update', noteId: note.id, patch: { tags: [...note.tags, t] } }).catch(() => {});
    setTagText('');
  };

  const nb = view.notebooks[note.notebookId];
  const B = ({ icon: Icon, on, onClick, title }) => (
    <button className={cls('icon-btn sm', on && 'on')} title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick} disabled={!editable}><Icon size={16} /></button>
  );

  return (
    <div className="note-editor">
      <div className="ne-head drag">
        <select className="select no-drag" style={{ width: 200, height: 30, padding: '0 28px 0 10px' }} value={note.notebookId} disabled={!editable}
          onChange={(e) => op({ type: 'note.update', noteId: note.id, patch: { notebookId: e.target.value } }).then(() => setRoute({ ...route, notebookId: route.notebookId === 'all' ? 'all' : e.target.value }))}>
          {Object.values(view.notebooks).map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
        </select>
        <div className="tag-input no-drag">
          <Hash size={14} color="var(--muted)" />
          {note.tags.map((t) => (
            <span key={t} className="tag">{t}{editable && <button onClick={() => op({ type: 'note.update', noteId: note.id, patch: { tags: note.tags.filter((x) => x !== t) } })}><X size={11} /></button>}</span>
          ))}
          {editable && <input placeholder="Tag hinzufügen" value={tagText} maxLength={40} onChange={(e) => setTagText(e.target.value)} onBlur={addTag}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); } }} />}
        </div>
        <span className="spacer" />
        {saving && <span className="hint"><RefreshCw size={12} /> Speichert…</span>}
        {editable && (
          <button className={cls('icon-btn', note.pinned && 'on')} title={note.pinned ? 'Lösen' : 'Anheften'} onClick={() => op({ type: 'note.update', noteId: note.id, patch: { pinned: !note.pinned } })}>
            {note.pinned ? <PinOff size={17} /> : <Pin size={17} />}
          </button>
        )}
        {!readOnly && <button className="icon-btn" onClick={menu.open}><MoreHorizontal size={18} /></button>}
      </div>
      {editable && editor && (
        <div className="ne-toolbar">
          <B icon={Undo2} title="Rückgängig (Ctrl+Z)" onClick={() => editor.chain().focus().undo().run()} />
          <B icon={Redo2} title="Wiederholen (Ctrl+Y)" onClick={() => editor.chain().focus().redo().run()} />
          <span className="sep" />
          <B icon={Heading1} title="Überschrift 1" on={editor.isActive('heading', { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} />
          <B icon={Heading2} title="Überschrift 2" on={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
          <B icon={Heading3} title="Überschrift 3" on={editor.isActive('heading', { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
          <span className="sep" />
          <B icon={Bold} title="Fett (Ctrl+B)" on={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} />
          <B icon={Italic} title="Kursiv (Ctrl+I)" on={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} />
          <B icon={UIcon} title="Unterstrichen (Ctrl+U)" on={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()} />
          <B icon={Strikethrough} title="Durchgestrichen" on={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()} />
          <B icon={Highlighter} title="Markieren" on={editor.isActive('highlight')} onClick={() => editor.chain().focus().toggleHighlight().run()} />
          <B icon={Code} title="Code" on={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()} />
          <B icon={Link2} title="Link (Ctrl+Klick öffnet ihn)" on={editor.isActive('link')} onClick={openLink} />
          <span className="sep" />
          <B icon={List} title="Aufzählung" on={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()} />
          <B icon={ListOrdered} title="Nummerierte Liste" on={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
          <B icon={ListChecks} title="Checkliste" on={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()} />
          <B icon={Quote} title="Zitat" on={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
          <B icon={SquareCode} title="Codeblock" on={editor.isActive('codeBlock')} onClick={() => editor.chain().focus().toggleCodeBlock().run()} />
          <B icon={Minus} title="Trennlinie" onClick={() => editor.chain().focus().setHorizontalRule().run()} />
          <B icon={ImagePlus} title="Bild einfügen" onClick={() => fileRef.current && fileRef.current.click()} />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" style={{ display: 'none' }}
            onChange={(e) => { insertImage(e.target.files[0], editor); e.target.value = ''; }} />
        </div>
      )}
      {remoteChanged && (
        <div className="ne-banner">
          <RefreshCw size={15} color="var(--gold)" />
          <span style={{ flex: 1 }}>{note.updatedByName || 'Jemand'} hat diese Notiz gerade geändert.</span>
          <button className="btn sm" onClick={applyRemote}>Neue Version laden</button>
          <button className="btn sm ghost" onClick={() => { knownRev.current = note.rev; setRemoteChanged(false); queue({ doc: editor.getJSON(), title }); }}>Meine behalten</button>
        </div>
      )}
      {note.trashed && (
        <div className="ne-banner">
          <Trash2 size={15} />
          <span style={{ flex: 1 }}>Diese Notiz liegt im Papierkorb.</span>
          {!readOnly && <button className="btn sm" onClick={() => op({ type: 'note.trash', noteId: note.id, trashed: false })}><RotateCcw size={14} />Wiederherstellen</button>}
        </div>
      )}
      <div className="ne-scroll" onClick={(e) => { if (e.target === e.currentTarget && editor && editable) editor.commands.focus('end'); }}>
        <div className="ne-content">
          <input className="ne-title" placeholder="Titel" value={title} readOnly={!editable} maxLength={200}
            onChange={(e) => { setTitle(e.target.value); queue({ title: e.target.value }); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); editor && editor.commands.focus('start'); } }} />
          <EditorContent editor={editor} />
        </div>
      </div>
      <div className="ne-foot">
        <span>{nb ? nb.title : ''}</span>
        <span title={dateTime(note.updatedAt)}>Zuletzt bearbeitet {relTime(note.updatedAt)}{note.updatedByName ? ` von ${(members[note.updatedBy] || {}).name || note.updatedByName}` : ''}</span>
        <span style={{ marginLeft: 'auto' }}>{note.text ? note.text.split(/\s+/).filter(Boolean).length : 0} Wörter</span>
      </div>
      {linkPop.anchor && (
        <Popover anchor={linkPop.anchor} onClose={linkPop.close} width={320}>
          <div className="pop-title">Link</div>
          <div style={{ padding: '0 8px 8px', display: 'flex', gap: 6 }}>
            <input className="input" autoFocus placeholder="https://…" value={linkText} onChange={(e) => setLinkText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') applyLink(); }} />
            <button className="btn primary" onClick={applyLink}>OK</button>
          </div>
        </Popover>
      )}
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={230} align="right">
          {!note.trashed ? (
            <MenuItem icon={Trash2} danger onClick={async () => { menu.close(); await flush(); op({ type: 'note.trash', noteId: note.id, trashed: true }); }}>In den Papierkorb</MenuItem>
          ) : (
            <>
              <MenuItem icon={RotateCcw} onClick={() => { menu.close(); op({ type: 'note.trash', noteId: note.id, trashed: false }); }}>Wiederherstellen</MenuItem>
              <MenuItem icon={Trash2} danger onClick={async () => {
                menu.close();
                const ok = await confirm({ title: 'Endgültig löschen?', message: `«${note.title || 'Ohne Titel'}» kann danach nicht wiederhergestellt werden.`, confirmLabel: 'Endgültig löschen', danger: true });
                if (ok) op({ type: 'note.delete', noteId: note.id });
              }}>Endgültig löschen</MenuItem>
            </>
          )}
        </Popover>
      )}
    </div>
  );
}
