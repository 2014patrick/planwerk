import { useEffect, useState } from 'react';
import {
  User, Users, Link2, ShieldCheck, Download, Info, Server, Copy, Check, Trash2, RefreshCw, Plug, KeyRound, FolderOpen,
  Upload, Lock, Wifi, Laptop, AlertTriangle, ShieldAlert, Clock, ExternalLink, Pencil, Moon, Sun, SlidersHorizontal,
  Power, ImageDown, Zap, Blocks, CalendarDays, Timer, Mail, RotateCcw, CheckCircle2, LayoutGrid,
} from 'lucide-react';
import { useApp } from '../store.jsx';
import { Avatar, Swatches, Switch, Modal } from './ui.jsx';
import { ROLE_LABELS, relTime, dateTime, cls } from '../util.js';
import { Brand } from './Sidebar.jsx';
import { RecoveryKeySetup, RestoreDialog } from './Recovery.jsx';
import { AKZENTE, DICHTEN, GROESSEN } from '../../vendor/sphere-core/design/darstellung.mjs';

const TABS = [
  { id: 'profile', label: 'Profil & Darstellung', icon: User },
  { id: 'general', label: 'Allgemein', icon: SlidersHorizontal },
  { id: 'team', label: 'Team & Host', icon: Users, localOnly: true },
  { id: 'connect', label: 'Mit Host verbinden', icon: Link2 },
  { id: 'security', label: 'Daten & Sicherheit', icon: ShieldCheck },
  { id: 'integrations', label: 'Verknüpfungen', icon: Blocks, localOnly: true },
  { id: 'updates', label: 'Updates', icon: Download },
  { id: 'about', label: 'Über Planwerk', icon: Info },
];

export default function Settings({ tab = 'profile' }) {
  const { setRoute, activeWs } = useApp();
  const tabs = TABS.filter((t) => !t.localOnly || activeWs === 'local');
  const current = tabs.find((t) => t.id === tab) ? tab : 'profile';
  return (
    <div className="settings">
      <div className="settings-nav">
        <div className="drag" style={{ height: 30 }} />
        {tabs.map((t) => (
          <button key={t.id} className={cls('nav-item', current === t.id && 'active')} onClick={() => setRoute({ type: 'settings', tab: t.id })}>
            <span className="nav-ico"><t.icon size={17} /></span><span className="nav-label">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="settings-body">
        <div className="drag" style={{ height: 24 }} />
        <div className="settings-inner">
          {current === 'profile' && <ProfileTab />}
          {current === 'general' && <GeneralTab />}
          {current === 'integrations' && <IntegrationsTab />}
          {current === 'team' && <TeamTab />}
          {current === 'connect' && <ConnectTab />}
          {current === 'security' && <SecurityTab />}
          {current === 'updates' && <UpdatesTab />}
          {current === 'about' && <AboutTab />}
        </div>
      </div>
    </div>
  );
}

function ProfileTab() {
  const { views, api, toast, ui, setUi, loadView } = useApp();
  const me = views.local ? views.local.me : null;
  const [name, setName] = useState(me ? me.name : '');
  if (!me) return null;
  const save = async (patch) => {
    try { await api.setProfile(patch); await loadView('local'); toast('Gespeichert', 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <h2>Profil & Darstellung</h2>
      <div className="hint">So erscheinst du bei anderen, wenn sie mit deinem Arbeitsbereich verbunden sind.</div>
      <div className="panel">
        <div className="row" style={{ gap: 16, marginBottom: 16 }}>
          <Avatar member={me} size="lg" />
          <div style={{ flex: 1 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Dein Name</label>
              <div className="row">
                <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save({ name: name.trim() })} />
                <button className="btn" disabled={!name.trim() || name.trim() === me.name} onClick={() => save({ name: name.trim() })}>Speichern</button>
              </div>
            </div>
          </div>
        </div>
        <div className="field"><label>Farbe</label><Swatches value={me.color} onChange={(c) => save({ color: c })} /></div>
      </div>
      <div className="panel">
        <h3>Darstellung</h3>
        <div className="setting-row">
          <div className="sr-text"><b>Farbschema</b><span>Dunkel im Sphere-Look oder hell.</span></div>
          <div className="seg">
            <button className={cls(ui.theme !== 'light' && 'on')} onClick={() => setUi({ theme: 'dark' })}><Moon size={14} />Dunkel</button>
            <button className={cls(ui.theme === 'light' && 'on')} onClick={() => setUi({ theme: 'light' })}><Sun size={14} />Hell</button>
          </div>
        </div>
        <Personalisierung ui={ui} setUi={setUi} />
        <div className="setting-row">
          <div className="sr-text"><b>Erledigte Aufgaben ausblenden</b><span>In Listen, Boards, «Heute» und «Demnächst».</span></div>
          <Switch checked={ui.hideDone !== false} onChange={(v) => setUi({ hideDone: v })} />
        </div>
      </div>
    </>
  );
}

/** Personalisierung (Kern Design 1.2): Akzentfarbe, Grösse der Oberfläche, Dichte – nur für dieses Gerät. */
function Personalisierung({ ui, setUi }) {
  const d = ui.darstellung || { akzent: '', dichte: 'normal', groesse: 100 };
  const dunkel = ui.theme !== 'light';
  const setzen = (patch) => setUi({ darstellung: { ...d, ...patch } });
  return (
    <>
      <div className="setting-row">
        <div className="sr-text"><b>Akzentfarbe</b><span>Farbe für Knöpfe, Auswahl und Markierungen. «Gold» ist Planwerks eigene Farbe.</span></div>
        <div className="akzente" role="radiogroup" aria-label="Akzentfarbe" data-testid="akzente">
          <button type="button" role="radio" aria-checked={!d.akzent} className={cls('akzent standard', !d.akzent && 'on')} onClick={() => setzen({ akzent: '' })} title="Planwerk (Gold)">Planwerk</button>
          {AKZENTE.map((a) => (
            <button
              key={a.id} type="button" role="radio" aria-checked={d.akzent === a.id} aria-label={a.name} title={a.name}
              data-akzent-wahl={a.id} className={cls('akzent', d.akzent === a.id && 'on')}
              style={{ background: dunkel ? a.dunkel : a.hell }} onClick={() => setzen({ akzent: a.id })}
            />
          ))}
        </div>
      </div>
      <div className="setting-row">
        <div className="sr-text"><b>Grösse der Oberfläche</b><span>Vergrössert oder verkleinert alles in Planwerk.</span></div>
        <select className="select" style={{ width: 110 }} value={d.groesse} data-testid="groesse" onChange={(e) => setzen({ groesse: +e.target.value })}>
          {GROESSEN.map((g) => <option key={g} value={g}>{g} %</option>)}
        </select>
      </div>
      <div className="setting-row">
        <div className="sr-text"><b>Dichte</b><span>Kompakt zeigt mehr auf einmal, luftig gibt mehr Platz zum Klicken.</span></div>
        <div className="seg" data-testid="dichte">
          {DICHTEN.map((x) => (
            <button key={x.id} data-wert={x.id} className={cls(d.dichte === x.id && 'on')} onClick={() => setzen({ dichte: x.id })}>{x.name}</button>
          ))}
        </div>
      </div>
    </>
  );
}

// --------------------------------------------------------------- Team ----
function TeamTab() {
  const { api, hostStatus: s, setHostStatus, toast, confirm } = useApp();
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState(null);
  const [role, setRole] = useState('editor');
  const [copied, setCopied] = useState(null);
  const [port, setPort] = useState('');
  const [wsName, setWsName] = useState('');
  useEffect(() => { if (s) { setPort(String(s.port)); setWsName(s.workspaceName); } }, [s && s.port, s && s.workspaceName]); // eslint-disable-line
  if (!s) return null;

  const toggle = async (on) => {
    setBusy(true);
    try { setHostStatus(await api.host.setEnabled(on)); if (on) toast('Host-Modus aktiv', 'success'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const createInvite = async () => {
    try { setInvite(await api.host.createInvite(role)); } catch (e) { toast(e.message, 'error'); }
  };
  const copy = async (text, key) => {
    await api.host.copy(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1800);
  };
  const settings = async (patch) => {
    try { setHostStatus(await api.host.settings(patch)); toast('Gespeichert', 'success'); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <>
      <h2>Team & Host</h2>
      <div className="hint">Mach diesen PC zum Host: Andere Planwerk-Geräte im selben Netzwerk (oder per VPN) verbinden sich direkt und verschlüsselt. Es gibt keinen Cloud-Server dazwischen.</div>

      <div className={cls('status-big', s.running && 'on')}>
        <div className="sb-icon"><Server size={22} /></div>
        <div className="sb-text">
          <b>{s.running ? 'Host-Modus aktiv' : 'Host-Modus aus'}</b>
          <span>{s.running ? `${s.online} Gerät(e) verbunden · Port ${s.port} · TLS 1.3` : 'Nur du siehst deine Daten. Aktiviere den Host-Modus, um andere einzuladen.'}</span>
        </div>
        <Switch checked={s.running} disabled={busy} onChange={toggle} />
      </div>

      {s.running && (
        <div className="panel">
          <h3><Plug size={17} />Gerät einladen</h3>
          <div className="hint">Der Code gilt 30 Minuten, funktioniert nur einmal und enthält den Fingerabdruck dieses Hosts. Übermittle ihn auf einem vertrauenswürdigen Weg (z. B. persönlich, Signal, Threema).</div>
          {!invite ? (
            <div className="row">
              <select className="select" style={{ width: 220 }} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="editor">Mitglied (darf bearbeiten)</option>
                <option value="viewer">Leser (nur ansehen)</option>
              </select>
              <button className="btn primary" onClick={createInvite}><KeyRound size={15} />Einladungscode erstellen</button>
            </div>
          ) : (
            <>
              {invite.codes.map((c, i) => (
                <div key={c.address} className="code-box">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="addr">{i === 0 ? 'Empfohlen · ' : ''}{c.iface} · {c.address}</div>
                    <div className="mono">{c.code}</div>
                  </div>
                  <button className="btn sm" onClick={() => copy(c.code, c.address)}>{copied === c.address ? <Check size={14} /> : <Copy size={14} />}{copied === c.address ? 'Kopiert' : 'Kopieren'}</button>
                </div>
              ))}
              <div className="row" style={{ marginTop: 6 }}>
                <span className="hint"><Clock size={13} /> gültig bis {new Date(invite.expiresAt).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} · Rolle: {ROLE_LABELS[invite.role]}</span>
                <span className="spacer" />
                <button className="btn sm ghost" onClick={() => setInvite(null)}>Fertig</button>
              </div>
            </>
          )}
          {s.fingerprintShort && (
            <div className="hint" style={{ marginTop: 12 }}>
              <ShieldCheck size={13} color="var(--success)" /> Fingerabdruck dieses Hosts: <span className="mono">{s.fingerprintShort}</span> – das neue Gerät zeigt denselben Wert an.
            </div>
          )}
        </div>
      )}

      {s.pendingJoins.length > 0 && (
        <div className="panel" style={{ borderColor: 'var(--gold-text)' }}>
          <h3><AlertTriangle size={17} />Wartende Beitrittsanfragen</h3>
          {s.pendingJoins.map((j) => (
            <div key={j.reqId} className="setting-row">
              <div className="sr-text"><b>{j.userName} · {j.deviceName}</b><span>IP {j.ip} · Rolle {ROLE_LABELS[j.role]}</span></div>
              <button className="btn danger sm" onClick={() => api.host.respondJoin(j.reqId, false)}>Ablehnen</button>
              <button className="btn primary sm" onClick={() => api.host.respondJoin(j.reqId, true)}>Zulassen</button>
            </div>
          ))}
        </div>
      )}

      <div className="panel">
        <h3><Laptop size={17} />Gekoppelte Geräte</h3>
        <div className="hint">Geräte sehen nur Projekte und Notizbücher, die du über «Freigeben» für sie freigibst.</div>
        {s.devices.length === 0 ? <div className="hint">Noch keine Geräte gekoppelt.</div> : (
          <table className="table">
            <thead><tr><th>Person</th><th>Rolle</th><th>Zuletzt</th><th /></tr></thead>
            <tbody>
              {s.devices.map((d) => (
                <tr key={d.id}>
                  <td>
                    <div className="row">
                      <Avatar member={{ name: d.userName, color: d.color, online: d.online }} size="sm" presence />
                      <div><b>{d.userName}</b><div className="hint">{d.name}{d.lastIp ? ` · ${d.lastIp}` : ''}</div></div>
                    </div>
                  </td>
                  <td>
                    <select className="select" style={{ height: 30, width: 130, padding: '0 26px 0 8px' }} value={d.role}
                      onChange={(e) => api.host.updateDevice(d.id, { role: e.target.value }).catch((err) => toast(err.message, 'error'))}>
                      <option value="editor">Mitglied</option>
                      <option value="viewer">Leser</option>
                    </select>
                  </td>
                  <td className="hint">{d.online ? <span style={{ color: 'var(--success)' }}>● online</span> : relTime(d.lastSeen)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn danger sm" onClick={async () => {
                      const ok = await confirm({ title: 'Gerät entfernen?', message: `${d.userName} (${d.name}) verliert sofort jeden Zugriff. Für einen neuen Zugang braucht es eine neue Einladung.`, confirmLabel: 'Entfernen', danger: true });
                      if (ok) api.host.removeDevice(d.id).catch((e) => toast(e.message, 'error'));
                    }}><Trash2 size={14} />Entfernen</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h3><Server size={17} />Host-Einstellungen</h3>
        <div className="setting-row">
          <div className="sr-text"><b>Neue Geräte bestätigen</b><span>Zusätzlich zum Einladungscode musst du jede Anfrage hier am Host zulassen. Empfohlen.</span></div>
          <Switch checked={s.requireApproval} onChange={(v) => settings({ requireApproval: v })} />
        </div>
        <div className="setting-row">
          <div className="sr-text"><b>Name des Arbeitsbereichs</b><span>So erscheint er auf verbundenen Geräten.</span></div>
          <input className="input" style={{ width: 220 }} value={wsName} maxLength={80} onChange={(e) => setWsName(e.target.value)} onBlur={() => wsName.trim() && wsName !== s.workspaceName && settings({ workspaceName: wsName.trim() })} />
        </div>
        <div className="setting-row">
          <div className="sr-text"><b>Port</b><span>Standard 47800. Beim ersten Start fragt Windows nach der Firewall-Freigabe: «Private Netzwerke» erlauben.</span></div>
          <input className="input" style={{ width: 100 }} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} onBlur={() => Number(port) !== s.port && settings({ port: Number(port) })} />
        </div>
        <div className="setting-row">
          <div className="sr-text"><b>Adressen dieses PCs</b><span>{s.addresses.map((a) => `${a.address} (${a.iface})`).join(' · ') || 'Keine Netzwerkverbindung'}</span></div>
        </div>
      </div>

      {s.log.length > 0 && (
        <div className="panel">
          <h3><ShieldAlert size={17} />Sicherheitsprotokoll</h3>
          {s.log.slice(0, 14).map((l, i) => (
            <div key={i} className={cls('log-line', ['auth-failed', 'banned', 'error'].includes(l.type) && 'warn')}>
              <small>{new Date(l.at).toLocaleTimeString('de-CH')}</small>
              <span>{{
                started: `Host gestartet (Port ${l.port})`, stopped: 'Host gestoppt',
                'device-online': `${l.name || 'Gerät'} verbunden (${l.ip})`, 'device-offline': `${l.name || 'Gerät'} getrennt`,
                'device-added': `Neues Gerät gekoppelt: ${l.userName} (${l.deviceName})`,
                'auth-failed': `Abgewiesen: ${l.reason} (${l.ip})`, banned: `IP ${l.ip} für 15 Min. gesperrt (zu viele Fehlversuche)`,
                error: `Fehler: ${l.message}`,
              }[l.type] || l.type}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------ Verbinden ----
function ConnectTab() {
  const { api, workspaces, toast, setActiveWs, pairPending, setPairPending, confirm, views, connectCode, setConnectCode } = useApp();
  const [code, setCode] = useState(connectCode || '');
  useEffect(() => { if (connectCode) { setCode(connectCode); setConnectCode(''); } }, [connectCode, setConnectCode]);
  const [name, setName] = useState(views.local ? views.local.me.name : '');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);
  const remotes = workspaces.filter((w) => w.kind === 'remote');
  const pair = async () => {
    setBusy(true);
    setPairPending(false);
    try {
      const r = await api.conn.pair(code.trim(), name.trim());
      toast(`Verbunden mit «${r.label}»`, 'success');
      setCode('');
      setActiveWs(r.id);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
    setPairPending(false);
  };
  return (
    <>
      <h2>Mit einem Host verbinden</h2>
      <div className="hint">Arbeite am Arbeitsbereich eines anderen PCs mit. Du brauchst dafür einen Einladungscode vom Host (beginnt mit «planwerk://»).</div>
      <div className="panel">
        <div className="field"><label>Einladungscode</label>
          <textarea className="textarea mono" style={{ minHeight: 70 }} placeholder="planwerk://192.168.1.20:47800/?fp=…&code=…" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="field"><label>Dein Name (für die anderen sichtbar)</label>
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="row">
          <button className="btn primary" disabled={busy || !code.trim() || !name.trim()} onClick={pair}>
            {busy ? <RefreshCw size={15} className="spin" /> : <Link2 size={15} />}{busy ? (pairPending ? 'Warte auf Bestätigung durch den Host…' : 'Verbinde…') : 'Verbinden'}
          </button>
          {busy && pairPending && <span className="hint">Der Host muss die Anfrage auf seinem PC zulassen.</span>}
        </div>
        <ul className="sec-list" style={{ marginTop: 14 }}>
          <li><ShieldCheck size={15} />Die Verbindung ist mit TLS 1.3 verschlüsselt und an den Fingerabdruck des Hosts gebunden. Ein Angreifer im Netzwerk kann sich nicht als Host ausgeben.</li>
          <li><KeyRound size={15} />Danach meldet sich dieses Gerät mit einem eigenen 256-Bit-Schlüssel an, der verschlüsselt auf diesem PC liegt.</li>
        </ul>
      </div>

      {remotes.length > 0 && (
        <div className="panel">
          <h3><Wifi size={17} />Verbundene Hosts</h3>
          {remotes.map((w) => (
            <div key={w.id} className="setting-row">
              <span className={cls('dot', w.status)} />
              <div className="sr-text">
                <b>{w.label}{w.hostName ? ` · ${w.hostName}` : ''}</b>
                <span>{w.host}:{w.port} · Fingerabdruck <span className="mono">{w.fingerprintShort}</span>{w.error ? ` · ${w.error}` : ''}</span>
              </div>
              <button className="btn sm" onClick={() => setActiveWs(w.id)}>Öffnen</button>
              <button className="icon-btn" title="Adresse ändern" onClick={() => setEdit({ id: w.id, host: w.host, port: String(w.port) })}><Pencil size={15} /></button>
              <button className="icon-btn" title="Neu verbinden" onClick={() => api.conn.reconnect(w.id)}><RefreshCw size={15} /></button>
              <button className="icon-btn" title="Verbindung entfernen" onClick={async () => {
                const ok = await confirm({ title: 'Verbindung entfernen?', message: `Die Verbindung zu «${w.label}» und der Geräteschlüssel werden gelöscht. Für einen neuen Zugang brauchst du eine neue Einladung.`, confirmLabel: 'Entfernen', danger: true });
                if (ok) { await api.conn.remove(w.id); setActiveWs('local'); }
              }}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      )}
      {edit && (
        <Modal title="Adresse des Hosts ändern" onClose={() => setEdit(null)} footer={(
          <><button className="btn ghost" onClick={() => setEdit(null)}>Abbrechen</button>
            <button className="btn primary" onClick={async () => { try { await api.conn.update(edit.id, { host: edit.host.trim(), port: Number(edit.port) }); setEdit(null); } catch (e) { toast(e.message, 'error'); } }}>Speichern</button></>
        )}>
          <div className="modal-body">
            <div className="hint" style={{ marginBottom: 12 }}>Wenn sich die IP-Adresse des Hosts geändert hat. Der Fingerabdruck bleibt gleich – eine Verbindung zu einem falschen Gerät ist dadurch ausgeschlossen.</div>
            <div className="row">
              <div className="field" style={{ flex: 1 }}><label>Adresse</label><input className="input" value={edit.host} onChange={(e) => setEdit({ ...edit, host: e.target.value })} /></div>
              <div className="field" style={{ width: 110 }}><label>Port</label><input className="input" value={edit.port} onChange={(e) => setEdit({ ...edit, port: e.target.value.replace(/\D/g, '') })} /></div>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------ Sicherheit ----
function SecurityTab() {
  const { api, info, toast, refreshInfo } = useApp();
  const [setup, setSetup] = useState(false);
  const [restore, setRestore] = useState(false);
  const [backups, setBackups] = useState(null);
  useEffect(() => { api.backup.list().then(setBackups).catch(() => setBackups([])); }, [api]);
  const [mode, setMode] = useState(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  if (!info) return null;
  const run = async () => {
    if (mode === 'export' && (pw.length < 8 || pw !== pw2)) return;
    setBusy(true);
    try {
      const r = mode === 'export' ? await api.backup.export(pw) : await api.backup.import(pw);
      if (r) toast(mode === 'export' ? 'Sicherung gespeichert' : 'Wiederhergestellt', 'success');
      setMode(null); setPw(''); setPw2('');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  return (
    <>
      <h2>Daten & Sicherheit</h2>
      <div className="hint">Alle Daten bleiben auf diesem PC. Planwerk sendet nichts an fremde Server. Die einzige Ausnahme ist die Update-Prüfung bei GitHub.</div>
      <div className={cls('panel', info.recovery && !info.recovery.set && 'attention')}>
        <h3><KeyRound size={17} />Wiederherstellungsschlüssel</h3>
        {info.recovery && info.recovery.set ? (
          <div className="setting-row">
            <div className="sr-text"><b><CheckCircle2 size={14} color="var(--success)" /> Eingerichtet am {dateTime(info.recovery.createdAt)}</b>
              <span>Damit öffnest du deine Daten und jede automatische Sicherung auch nach einer Neuinstallation von Windows oder auf einem neuen PC.</span></div>
            <button className="btn" onClick={() => setSetup('renew')}>Neuer Schlüssel…</button>
          </div>
        ) : (
          <div className="setting-row">
            <div className="sr-text"><b><AlertTriangle size={14} color="var(--warn)" /> Noch nicht eingerichtet</b>
              <span>Ohne diesen Schlüssel sind deine Daten und Sicherungen nach einer Neuinstallation von Windows oder auf einem anderen PC nicht mehr lesbar.</span></div>
            <button className="btn primary" onClick={() => setSetup('new')}><KeyRound size={15} />Jetzt einrichten</button>
          </div>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={() => setRestore(true)}><RotateCcw size={15} />Wiederherstellen…</button>
          <span className="hint">Daten von einem alten PC oder aus einer automatischen Sicherung holen.</span>
        </div>
      </div>
      {setup && <RecoveryKeySetup renew={setup === 'renew'} onCancel={() => setSetup(false)} onDone={() => { setSetup(false); refreshInfo(); }} />}
      {restore && <RestoreDialog onClose={() => setRestore(false)} />}
      <div className="panel">
        <h3><Lock size={17} />Schutz deiner Daten</h3>
        <ul className="sec-list">
          <li><ShieldCheck size={15} />Daten verschlüsselt mit AES-256-GCM – pro Projekt und Notiz eine eigene Datei, Bilder und Anhänge ebenfalls einzeln verschlüsselt.</li>
          <li><ShieldCheck size={15} />Tägliche Sicherung des ganzen Stands (14 Tage){backups ? ` – zurzeit ${backups.length}` : ''}. Mit dem Wiederherstellungsschlüssel auf jedem PC lesbar.</li>
          {info.keyProtected
            ? <li><ShieldCheck size={15} />Schlüssel durch Windows (DPAPI) an dein Benutzerkonto gebunden.</li>
            : <li className="warn"><AlertTriangle size={15} />Achtung: Kein System-Schlüsselspeicher verfügbar – Schlüssel liegt ungeschützt im Datenordner.</li>}
          <li><ShieldCheck size={15} />Abgeschottete Oberfläche (Sandbox, strikte Content-Security-Policy, kein Internetzugriff).</li>
          <li><ShieldCheck size={15} />Team-Verbindungen nur mit TLS 1.3, gepinntem Zertifikat, Einmal-Einladung und Bestätigung am Host.</li>
          <li><ShieldCheck size={15} />Updates werden nur installiert, wenn ihre Ed25519-Signatur und Prüfsumme stimmen.</li>
        </ul>
      </div>
      <div className="panel">
        <h3><FolderOpen size={17} />Speicherort</h3>
        <div className="code-box"><span className="mono">{info.dataDir}</span><button className="btn sm" onClick={() => api.backup.openFolder()}><FolderOpen size={14} />Öffnen</button></div>
        <div className="hint">{info.portableData ? 'Portabler Modus: Daten liegen neben der .exe.' : 'Tipp: Für einen komplett portablen Betrieb (z. B. USB-Stick) einen Ordner «Planwerk-Daten» neben die .exe legen.'}</div>
        {info.datenUmzug && (
          <div className="hint" style={{ marginTop: 8 }}><AlertTriangle size={13} /> Die Daten konnten noch nicht in den neuen Ordner im Benutzerordner übernommen werden ({info.datenUmzug.meldung}). Planwerk arbeitet weiter am bisherigen Ort und versucht es beim nächsten Start nochmals – es geht nichts verloren.</div>
        )}
      </div>
      <div className="panel">
        <h3><KeyRound size={17} />Verschlüsselte Sicherung</h3>
        <div className="hint">Eine einzelne Datei mit allem, auch Bildern und Anhängen – für den Umzug oder als zusätzliches Backup. Mit deinem Passwort verschlüsselt (scrypt + AES-256). Ohne Passwort lässt sie sich nicht öffnen.</div>
        <div className="row">
          <button className="btn" onClick={() => setMode('export')}><Upload size={15} />Sicherung exportieren</button>
          <button className="btn" onClick={() => setMode('import')}><Download size={15} />Sicherung wiederherstellen</button>
        </div>
      </div>
      {mode && (
        <Modal title={mode === 'export' ? 'Sicherung exportieren' : 'Sicherung wiederherstellen'} onClose={() => setMode(null)} footer={(
          <><button className="btn ghost" onClick={() => setMode(null)}>Abbrechen</button>
            <button className="btn primary" disabled={busy || pw.length < 8 || (mode === 'export' && pw !== pw2)} onClick={run}>{mode === 'export' ? 'Datei speichern…' : 'Datei wählen…'}</button></>
        )}>
          <div className="modal-body">
            <div className="field"><label>Passwort (mind. 8 Zeichen)</label><input className="input" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></div>
            {mode === 'export' && (
              <div className="field"><label>Passwort wiederholen</label><input className="input" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} />
                {pw2 && pw !== pw2 && <span className="hint" style={{ color: 'var(--danger)' }}>Passwörter stimmen nicht überein.</span>}
              </div>
            )}
            <div className="hint">{mode === 'export' ? 'Gut aufbewahren – das Passwort lässt sich nicht wiederherstellen.' : 'Der aktuelle Stand wird vorher automatisch gesichert.'}</div>
          </div>
        </Modal>
      )}
    </>
  );
}

// --------------------------------------------------------------- Updates ----
function UpdatesTab() {
  const { api, info, updateState: u, setUi, ui } = useApp();
  if (info && info.variant === 'store') {
    return (
      <>
        <h2>Updates</h2>
        <div className="status-big on">
          <div className="sb-icon"><Download size={22} /></div>
          <div className="sb-text"><b>Planwerk {info.version} <span className="hint" style={{ fontWeight: 400 }}>· Microsoft Store</span></b><span>Updates kommen über den Microsoft Store.</span></div>
        </div>
      </>
    );
  }
  if (!info || !u) return null;
  const text = {
    idle: 'Noch nicht geprüft', checking: 'Suche nach Updates…', uptodate: 'Planwerk ist aktuell.',
    available: `Version ${u.version} verfügbar.`, downloading: `Lade Version ${u.version} herunter… ${u.progress}%`,
    ready: `Version ${u.version} ist geprüft und bereit – wird beim Beenden oder nächsten Start installiert.`, installing: 'Wird installiert…',
    manual: `Version ${u.version} verfügbar – bitte manuell herunterladen.`, error: `Fehler: ${u.error}`,
  }[u.status];
  const variantText = { portable: 'Portable Version (.exe)', installed: 'Installierte Version', store: 'Microsoft Store', dev: 'Entwicklungsversion' }[info.variant] || '';
  return (
    <>
      <h2>Updates</h2>
      <div className="hint">Updates kommen von GitHub ({info.repo}) und werden vor der Installation kryptografisch geprüft.</div>
      <div className={cls('status-big', ['uptodate', 'ready'].includes(u.status) && 'on')}>
        <div className="sb-icon">{u.status === 'checking' || u.status === 'downloading' ? <RefreshCw size={22} /> : <Download size={22} />}</div>
        <div className="sb-text"><b>Planwerk {info.version} <span className="hint" style={{ fontWeight: 400 }}>· {variantText}</span></b><span>{text}{u.checkedAt ? ` · geprüft ${relTime(u.checkedAt)}` : ''}</span></div>
        {u.status === 'ready'
          ? <button className="btn primary" onClick={() => api.update.install()}>Jetzt neu starten</button>
          : <button className="btn" disabled={['checking', 'downloading'].includes(u.status)} onClick={() => api.update.check()}><RefreshCw size={15} />Prüfen</button>}
      </div>
      {u.status === 'downloading' && <div className="progress" style={{ marginBottom: 16 }}><div style={{ width: `${u.progress}%` }} /></div>}
      {u.status === 'ready' && u.error && <div className="panel attention"><div className="hint"><AlertTriangle size={13} /> {u.error} Planwerk versucht es beim nächsten Beenden erneut.</div></div>}
      {u.installed && <div className="panel"><CheckCircle2 size={15} color="var(--success)" /> Update auf Version {u.installed.version} wurde erfolgreich installiert{u.installed.from ? ` (vorher ${u.installed.from})` : ''}.</div>}
      {u.failed && u.failed.version === u.version && (
        <div className="panel attention">
          <h3><AlertTriangle size={17} />Installation von Version {u.failed.version} hat nicht geklappt</h3>
          <div className="hint">{u.failed.blocked
            ? (info.variant === 'installed'
              ? 'Planwerk hat es dreimal versucht und installiert diese Version nicht mehr automatisch. Lade bitte den Installer von GitHub und führe ihn aus (Planwerk vorher beenden).'
              : 'Planwerk hat es dreimal versucht und installiert diese Version nicht mehr automatisch. Lade sie bitte von GitHub und ersetze die .exe von Hand (Planwerk vorher beenden).')
            : `Versuch ${u.failed.attempts} von 3 – Planwerk versucht es beim nächsten Beenden erneut, ohne neu herunterzuladen.`}</div>
          {u.failed.error && <div className="hint" style={{ marginTop: 6 }}>Grund: {u.failed.error}</div>}
          {u.failed.log && <pre className="log-box">{u.failed.log}</pre>}
          <button className="btn sm" onClick={() => api.openExternal(u.releaseUrl)}><ExternalLink size={14} />Download-Seite öffnen</button>
        </div>
      )}
      {u.notes && ['available', 'ready', 'downloading', 'manual'].includes(u.status) && (
        <div className="panel"><h3>Neu in Version {u.version}</h3><div style={{ whiteSpace: 'pre-wrap', color: 'var(--text-2)' }}>{u.notes}</div></div>
      )}
      <div className="panel">
        <div className="setting-row">
          <div className="sr-text"><b>Updates automatisch installieren</b><span>Prüft alle 6 Stunden und lädt im Hintergrund. Installiert wird beim Beenden – oder, falls der PC mit offenem Planwerk ausgeschaltet wurde, beim nächsten Start.</span></div>
          <Switch checked={ui.autoUpdate !== false} onChange={(v) => setUi({ autoUpdate: v })} />
        </div>
        {info.variant === 'dev' && (
          <div className="hint" style={{ marginTop: 8 }}><AlertTriangle size={13} /> Diese Version läuft weder als portable .exe noch installiert – Updates werden nur angezeigt.</div>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn ghost sm" onClick={() => api.openExternal(u.releaseUrl)}><ExternalLink size={14} />Versionshinweise auf GitHub</button>
        </div>
      </div>
    </>
  );
}

function AboutTab() {
  const { info, api } = useApp();
  if (!info) return null;
  return (
    <>
      <div className="panel" style={{ textAlign: 'center', padding: 36 }}>
        <span className="logo-mark lg" style={{ margin: '0 auto' }} />
        <h2 style={{ marginTop: 16 }}>Planwerk</h2>
        <div className="hint">Boards, Aufgaben und Notizen – lokal, verschlüsselt, im Team.</div>
        <div style={{ marginTop: 10 }}><span className="chip gold">Version {info.version}</span></div>
        <div style={{ marginTop: 22 }}><Brand /></div>
        <div className="hint" style={{ marginTop: 18 }}>© {new Date().getFullYear()} Sphere Interactive · Schweiz</div>
        <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => api.openExternal('https://sphere-interactive.com')}><ExternalLink size={14} />sphere-interactive.com</button>
      </div>
      <div className="panel">
        <h3>Tastenkürzel</h3>
        <table className="table">
          <tbody>
            {[['Q', 'Schnell-Erfassung einer Aufgabe'], ['Ctrl + K', 'Suchen & springen'], ['Ctrl + Shift + N', 'Neue Notiz'], ['Esc', 'Dialog schliessen'],
              ['Ctrl + Enter', 'Beschreibung / Kommentar speichern'], ['Ctrl + Klick', 'Link in Notiz öffnen'], ['.eml ins Fenster ziehen', 'Aufgabe aus einer E-Mail']].map(([k, v]) => (
              <tr key={k}><td style={{ width: 160 }}><span className="kbd" style={{ fontSize: 12 }}>{k}</span></td><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
        <h3 style={{ marginTop: 16 }}>Schnell-Erfassung verstehen</h3>
        <div className="hint">«Offerte senden <b>morgen 14:00</b> <b>p1</b> <b>#Kunden</b> <b>@Wichtig</b>» erkennt Datum, Uhrzeit, Priorität, Projekt und Label. Auch: heute, übermorgen, Montag…Sonntag, nächste Woche, in 3 Tagen, 24.12., um 14.30, jeden Tag, werktags, jeden Montag, montags, wöchentlich, monatlich. Beträge wie «3.50 CHF» bleiben im Titel.</div>
      </div>
      <div className="hint" style={{ textAlign: 'center' }}>{info.exePath || info.dataDir} · {dateTime(Date.now())}</div>
    </>
  );
}

// ------------------------------------------------------------- Allgemein ----
function GeneralTab() {
  const { api, info, ui, setUi, toast, refreshInfo } = useApp();
  const images = ui.images || { autoCompress: true, maxPx: 2560 };
  const canAutostart = info && info.variant !== 'dev' && info.variant !== 'store' && info.platform === 'win32';
  const imStore = info && info.variant === 'store';
  const system = async (patch) => {
    try { await api.setSystem(patch); await refreshInfo(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <h2>Allgemein</h2>
      <div className="panel">
        <h3><Power size={17} />Start</h3>
        <div className="setting-row">
          <div className="sr-text"><b>Mit Windows starten</b><span>{canAutostart ? 'Planwerk startet bei der Anmeldung automatisch – praktisch als Host fürs Team.' : imStore ? 'In der Store-Version unter Windows-Einstellungen → Apps → Autostart einschalten.' : 'Nur für die installierte oder portable Version unter Windows.'}</span></div>
          <Switch checked={!!ui.autostart} disabled={!canAutostart} onChange={(v) => system({ autostart: v })} />
        </div>
        <div className="setting-row">
          <div className="sr-text"><b>Im Hintergrund starten</b><span>Beim Autostart nur im Infobereich (unten rechts) – das Fenster öffnet sich per Klick aufs Symbol.</span></div>
          <Switch checked={ui.autostartHidden !== false} disabled={!canAutostart || !ui.autostart} onChange={(v) => system({ autostartHidden: v })} />
        </div>
      </div>
      <div className="panel">
        <h3><ImageDown size={17} />Bilder und Fotos</h3>
        <div className="setting-row">
          <div className="sr-text"><b>Grosse Bilder automatisch verkleinern</b><span>Gilt für Bilder in Notizen und Fotos als Anhang. Spart viel Platz (Handyfotos oft von 5 MB auf unter 1 MB) und entfernt dabei Metadaten wie den GPS-Standort.</span></div>
          <Switch checked={images.autoCompress !== false} onChange={(v) => setUi({ images: { ...images, autoCompress: v } })} />
        </div>
        <div className="setting-row">
          <div className="sr-text"><b>Maximale Grösse</b><span>Längste Seite in Pixel. 2560 reicht für Bildschirm und Ausdruck A4.</span></div>
          <select className="select" style={{ width: 170 }} value={images.maxPx || 2560} disabled={images.autoCompress === false}
            onChange={(e) => setUi({ images: { ...images, maxPx: Number(e.target.value) } })}>
            <option value={1600}>1600 px (klein)</option>
            <option value={1920}>1920 px (Full HD)</option>
            <option value={2560}>2560 px (empfohlen)</option>
            <option value={4096}>4096 px (gross)</option>
          </select>
        </div>
      </div>
      <div className="panel">
        <h3><Zap size={17} />Vorlagen</h3>
        <div className="setting-row">
          <div className="sr-text"><b>Elektro-Vorlagen anzeigen</b><span>Projektvorlagen «Elektroinstallation», «Abnahme & Sicherheitsnachweis», «Service & Störungen» sowie Checklisten wie «Mess- und Prüfprotokoll (NIN)».</span></div>
          <Switch checked={ui.elektro !== false} onChange={(v) => setUi({ elektro: v })} />
        </div>
        <div className="hint">Eigene Vorlagen: Im Projekt über «…» → «Als Vorlage speichern».</div>
      </div>
    </>
  );
}

// --------------------------------------------------------- Verknüpfungen ----
function IntegrationsTab() {
  const { api, toast } = useApp();
  const [st, setSt] = useState(null);
  const load = () => api.integrations.status().then(setSt).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []); // eslint-disable-line
  if (!st) return null;
  const run = async (fn) => { try { setSt(await fn()); } catch (e) { toast(e.message, 'error'); } };
  const copy = async (kind) => { try { await api.integrations.copyCode(kind); toast('Verknüpfungscode kopiert – in der anderen App einfügen', 'success'); } catch (e) { toast(e.message, 'error'); } };
  const linkInfo = (x, app) => (
    <div className="hint" style={{ marginTop: 6 }}>
      {x.lastWrite ? `Zuletzt aktualisiert ${relTime(x.lastWrite.at)} · ${x.lastWrite.count} ${x.lastWrite.count === 1 ? 'Eintrag' : 'Einträge'}` : 'Noch nicht geschrieben'}
      {' · '}{x.reply ? <span style={{ color: 'var(--success)' }}>{app} hat zuletzt {relTime(Date.parse(x.reply.at) || Date.now())} gelesen</span> : `${app} hat noch nicht gelesen`}
    </div>
  );
  return (
    <>
      <h2>Verknüpfungen</h2>
      <div className="hint">Planwerk arbeitet mit deinen anderen Sphere-Apps auf diesem PC zusammen. Alles bleibt lokal: Planwerk legt verschlüsselte Dateien in einen gemeinsamen Ordner, die nur die verknüpfte App mit ihrem Code lesen kann. Jede Verknüpfung ist einzeln ein- und ausschaltbar.</div>

      <div className="panel">
        <h3><LayoutGrid size={17} />Sphere-Apps</h3>
        <div className="hint">
          Mit dem Knopf oben links (oder <span className="kbd">Alt</span>+<span className="kbd">A</span>) wechselst du zu einer anderen Sphere-App, <span className="kbd">Alt</span>+<span className="kbd">1</span> … <span className="kbd">9</span> öffnet sie direkt (1 Zenit, 2 Mail, 3 Planwerk, 4 Folio, 8 Bastion, 9 Orbit). Nicht installierte Apps lassen sich dort installieren.
          In einer Aufgabe macht «Termin in Zenit» einen Vorschlag in Zenit, in Mail macht «Aufgabe in Planwerk» einen Vorschlag hier – gespeichert wird immer erst in der anderen App.
        </div>
      </div>

      <div className="panel">
        <div className="setting-row">
          <div className="sr-text"><b><CalendarDays size={15} /> Zenit – Fälligkeiten im Planer</b>
            <span>Aufgaben mit Datum erscheinen in Zenit als eigener Kalender «Planwerk» (nur lesen, ab Zenit 1.6). Ein Klick auf die Aufgabe öffnet sie in Planwerk.</span></div>
          <Switch checked={st.zenit.enabled} onChange={(v) => run(() => (v ? api.integrations.enable('zenit', { onlyMine: st.zenit.onlyMine }) : api.integrations.disable('zenit')))} />
        </div>
        {st.zenit.enabled && (
          <>
            <div className="setting-row">
              <div className="sr-text"><b>Nur meine Aufgaben</b><span>Nur Aufgaben, die dir oder niemandem zugewiesen sind.</span></div>
              <Switch checked={st.zenit.onlyMine} onChange={(v) => run(() => api.integrations.enable('zenit', { onlyMine: v }))} />
            </div>
            <div className="row">
              <button className="btn" onClick={() => copy('zenit')}><Copy size={15} />Verknüpfungscode kopieren</button>
              <button className="btn ghost sm" onClick={() => run(() => api.integrations.renew('zenit'))}>Neuer Code</button>
              <span className="hint">In Zenit: Einstellungen → Konten → «Verknüpfung mit Planwerk» → Code einfügen.</span>
            </div>
            {linkInfo(st.zenit, 'Zenit')}
          </>
        )}
      </div>

      <div className="panel">
        <div className="setting-row">
          <div className="sr-text"><b><Timer size={15} /> Orbit – Zeit auf Aufgaben buchen</b>
            <span>Projekte und offene Aufgaben stehen in Orbit beim Stempeln zur Auswahl. Die gebuchte Zeit erscheint danach in Planwerk auf der Karte.</span></div>
          <Switch checked={st.orbit.enabled} onChange={(v) => run(() => (v ? api.integrations.enable('orbit') : api.integrations.disable('orbit')))} />
        </div>
        {st.orbit.enabled && (
          <>
            <div className="row">
              <button className="btn" onClick={() => copy('orbit')}><Copy size={15} />Verknüpfungscode kopieren</button>
              <button className="btn ghost sm" onClick={() => run(() => api.integrations.renew('orbit'))}>Neuer Code</button>
              <span className="hint">In Orbit: Einstellungen → Planwerk → Code einfügen.</span>
            </div>
            {linkInfo(st.orbit, 'Orbit')}
          </>
        )}
      </div>

      <div className="panel">
        <div className="setting-row">
          <div className="sr-text"><b><Mail size={15} /> Mail – Aufgabe aus einer E-Mail</b>
            <span>In Mail (ab Version 1.1) macht «Aufgabe in Planwerk» einen Vorschlag: Planwerk öffnet die Schnell-Erfassung mit Betreff und Text – angelegt wird erst, wenn du «Hinzufügen» klickst. Dafür braucht es keinen Code. Unabhängig davon kannst du jederzeit eine .eml-Datei ins Planwerk-Fenster ziehen.</span></div>
        </div>
      </div>

      <div className="row">
        <button className="btn ghost sm" onClick={() => api.integrations.openFolder()}><FolderOpen size={14} />Ordner der Verknüpfungen</button>
        <span className="hint mono" style={{ fontSize: 11 }}>{st.dir}</span>
      </div>
      {st.error && <div className="hint" style={{ color: 'var(--danger)' }}>Fehler: {st.error}</div>}
    </>
  );
}
