import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X, AlertTriangle, CheckCircle2, CircleX, Info, Flag, Calendar, Tag, Plus, Repeat, Sun, Sunrise, CalendarDays, Ban } from 'lucide-react';
import { useApp } from '../store.jsx';
import { COLORS, COLOR_NAMES, PRIORITY, REPEAT_LABELS, initials, inkOn, inAppLeiste, todayStr, addDays, parseDate, toDateStr, formatDue, cls } from '../util.js';

export function Modal({ title, onClose, children, footer, className = '', wide = false, hideHead = false, closable = true }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && closable && !inAppLeiste(e)) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, closable]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (closable && e.target === e.currentTarget) onClose(); }}>
      <div className={cls('modal', wide && 'wide', className)} role="dialog" aria-modal="true">
        {!hideHead && (
          <div className="modal-head">
            <h2>{title}</h2>
            {closable && <button className="icon-btn" onClick={onClose} title="Schliessen (Esc)"><X size={18} /></button>}
          </div>
        )}
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Schwebendes Menü, an einem Element ausgerichtet. */
export function Popover({ anchor, onClose, children, width, align = 'left' }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor.getBoundingClientRect();
    const el = ref.current.getBoundingClientRect();
    let top = r.bottom + 6;
    let left = align === 'right' ? r.right - el.width : r.left;
    if (top + el.height > window.innerHeight - 12) top = Math.max(12, r.top - el.height - 6);
    left = Math.min(Math.max(12, left), window.innerWidth - el.width - 12);
    setPos({ top, left });
  }, [anchor, align]);
  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !(anchor && anchor.contains(e.target))) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape' && !inAppLeiste(e)) { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} className="popover" style={{ top: pos.top, left: pos.left, width }} onMouseDown={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

/** Hook für Popover-Anker. */
export function usePop() {
  const [anchor, setAnchor] = useState(null);
  return {
    anchor,
    open: (e) => { e.stopPropagation(); setAnchor(anchor ? null : e.currentTarget); },
    close: () => setAnchor(null),
  };
}

export function MenuItem({ icon: Icon, children, onClick, danger, checked, kb }) {
  return (
    <button className={cls('menu-item', danger && 'danger', kb && 'kb')} onClick={onClick}>
      {Icon !== undefined && <span className="mi-ico">{Icon ? <Icon size={16} /> : null}</span>}
      <span style={{ flex: 1 }}>{children}</span>
      {checked && <Check size={15} className="check" />}
    </button>
  );
}

export function Avatar({ member, size = '', presence = false }) {
  const m = member || { name: '?', color: 'grau' };
  const bg = COLORS[m.color] || COLORS.grau;
  return (
    <span className={cls('avatar', size)} style={{ background: bg, color: inkOn(bg) }} title={m.name}>
      {initials(m.name)}
      {presence && m.online && <span className="presence" />}
    </span>
  );
}

export function Switch({ checked, onChange, disabled }) {
  return (
    <label className="switch" style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function Swatches({ value, onChange, colors = Object.keys(COLORS) }) {
  return (
    <div className="swatches">
      {colors.map((c) => (
        <button key={c} className={cls('swatch', value === c && 'on')} style={{ background: COLORS[c] }} title={COLOR_NAMES[c]} onClick={() => onChange(c)}>
          {value === c && <Check size={14} />}
        </button>
      ))}
    </div>
  );
}

export function TaskCheck({ task, onToggle, square = false, disabled }) {
  return (
    <button
      className={cls('cbox', task.priority < 4 && `p${task.priority}`, task.done && 'on', square && 'sq')}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onToggle(); }}
      title={task.done ? 'Als offen markieren' : 'Erledigen'}
      aria-label="Erledigt"
    >
      <Check size={11} strokeWidth={3.2} />
    </button>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return createPortal(
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={cls('toast', t.kind)} role={t.kind === 'error' ? 'alert' : 'status'}>
          {t.kind === 'error' ? <CircleX size={16} /> : t.kind === 'warn' ? <AlertTriangle size={16} /> : t.kind === 'success' ? <CheckCircle2 size={16} /> : <Info size={16} />}
          <span style={{ flex: 1 }}>{t.text}</span>
          {t.action && (
            <button className="toast-action" onClick={() => { dismissToast(t.id); t.action.run(); }}>{t.action.label}</button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function ConfirmHost() {
  const { confirmState: c } = useApp();
  if (!c) return null;
  return (
    <Modal
      title={c.title}
      onClose={() => c.resolve(false)}
      footer={(
        <>
          <button className="btn ghost" onClick={() => c.resolve(false)}>Abbrechen</button>
          <button className={cls('btn', c.danger ? 'danger' : 'primary')} autoFocus onClick={() => c.resolve(true)}>{c.confirmLabel || 'OK'}</button>
        </>
      )}
    >
      <div className="modal-body" style={{ color: 'var(--text-2)' }}>{c.message}</div>
    </Modal>
  );
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="empty">
      <div className="empty-ico"><Icon size={28} /></div>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------- Picker ----
export function DuePopover({ anchor, onClose, due, time, repeat, onChange }) {
  const today = todayStr();
  const nextMonday = (() => {
    const d = parseDate(today);
    const delta = ((8 - d.getDay()) % 7) || 7;
    return addDays(today, delta);
  })();
  const weekend = (() => {
    const d = parseDate(today);
    const delta = (6 - d.getDay() + 7) % 7 || 7;
    return addDays(today, delta);
  })();
  const set = (patch) => onChange(patch);
  return (
    <Popover anchor={anchor} onClose={onClose} width={270}>
      <div className="pop-title">Fälligkeit</div>
      <MenuItem icon={Sun} onClick={() => { set({ due: today }); onClose(); }} checked={due === today}>Heute</MenuItem>
      <MenuItem icon={Sunrise} onClick={() => { set({ due: addDays(today, 1) }); onClose(); }} checked={due === addDays(today, 1)}>Morgen</MenuItem>
      <MenuItem icon={CalendarDays} onClick={() => { set({ due: weekend }); onClose(); }}>Dieses Wochenende</MenuItem>
      <MenuItem icon={Calendar} onClick={() => { set({ due: nextMonday }); onClose(); }}>Nächste Woche</MenuItem>
      <MenuItem icon={Ban} onClick={() => { set({ due: null, time: null, repeat: null }); onClose(); }}>Kein Datum</MenuItem>
      <div className="menu-sep" />
      <div style={{ padding: '6px 8px', display: 'grid', gridTemplateColumns: '1fr 96px', gap: 6 }}>
        <input className="input" type="date" value={due || ''} onChange={(e) => set({ due: e.target.value || null })} />
        <input className="input" type="time" value={time || ''} onChange={(e) => set({ time: e.target.value || null, ...(due ? {} : { due: today }) })} />
      </div>
      <div style={{ padding: '4px 8px 8px' }}>
        <select className="select" value={repeat || ''} onChange={(e) => set({ repeat: e.target.value || null, ...(due ? {} : { due: today }) })}>
          <option value="">Keine Wiederholung</option>
          {Object.entries(REPEAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
    </Popover>
  );
}

export function PriorityPopover({ anchor, onClose, value, onChange }) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={210}>
      <div className="pop-title">Priorität</div>
      {[1, 2, 3, 4].map((p) => (
        <MenuItem key={p} icon={() => <Flag size={16} color={PRIORITY[p].color} fill={p < 4 ? PRIORITY[p].color : 'none'} />} checked={value === p} onClick={() => { onChange(p); onClose(); }}>
          {PRIORITY[p].label}
        </MenuItem>
      ))}
    </Popover>
  );
}

export function LabelPopover({ anchor, onClose, value, onChange, labels, canCreate, onCreate }) {
  const [q, setQ] = useState('');
  const [color, setColor] = useState('blau');
  const list = Object.values(labels).filter((l) => l.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const exact = Object.values(labels).some((l) => l.name.toLowerCase() === q.trim().toLowerCase());
  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <div className="pop-title">Labels</div>
      <div style={{ padding: '0 6px 6px' }}>
        <input className="input" autoFocus placeholder="Suchen oder neu erstellen…" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={async (e) => {
            if (e.key === 'Enter' && q.trim() && !exact && canCreate) {
              const id = await onCreate(q.trim(), color);
              if (id) onChange([...value, id]);
              setQ('');
            }
          }} />
      </div>
      {list.map((l) => (
        <MenuItem key={l.id} icon={() => <Tag size={15} color={COLORS[l.color]} />} checked={value.includes(l.id)} onClick={() => toggle(l.id)}>{l.name}</MenuItem>
      ))}
      {q.trim() && !exact && canCreate && (
        <>
          <div className="menu-sep" />
          <div style={{ padding: '6px 8px' }}><Swatches value={color} onChange={setColor} /></div>
          <MenuItem icon={Plus} onClick={async () => { const id = await onCreate(q.trim(), color); if (id) onChange([...value, id]); setQ(''); }}>
            Label «{q.trim()}» erstellen
          </MenuItem>
        </>
      )}
      {!list.length && !q && <div className="hint" style={{ padding: '6px 10px' }}>Noch keine Labels.</div>}
    </Popover>
  );
}

export function MemberPopover({ anchor, onClose, value, onChange, members }) {
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <Popover anchor={anchor} onClose={onClose} width={260}>
      <div className="pop-title">Zuständig</div>
      {members.map((m) => (
        <MenuItem key={m.id} icon={() => <Avatar member={m} size="sm" />} checked={value.includes(m.id)} onClick={() => toggle(m.id)}>
          {m.name} <span className="hint">· {m.device}</span>
        </MenuItem>
      ))}
    </Popover>
  );
}

export function DueBadge({ task }) {
  if (!task.due) return null;
  const cl = task.done ? 'done' : (() => {
    const diff = Math.round((parseDate(task.due) - parseDate(todayStr())) / 86400000);
    return diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff <= 2 ? 'soon' : '';
  })();
  return (
    <span className={cls('badge', cl)}>
      {task.repeat ? <Repeat size={13} /> : <Calendar size={13} />}
      {formatDue(task.due, task.time)}
    </span>
  );
}

export { toDateStr };
