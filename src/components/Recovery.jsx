import { useEffect, useState } from 'react';
import { KeyRound, Copy, Printer, ShieldCheck, FolderOpen, FileArchive, RefreshCw, AlertTriangle, LogOut, RotateCcw, Laptop } from 'lucide-react';
import { useApp } from '../store.jsx';
import { Modal } from './ui.jsx';
import { dateTime, cls } from '../util.js';

/**
 * Wiederherstellungsschlüssel einrichten: anzeigen → aufbewahren → 3 Gruppen
 * zur Kontrolle eintippen. Erst danach wird er gespeichert.
 */
export function RecoveryKeySetup({ onDone, onCancel, renew = false }) {
  const { api, toast } = useApp();
  const [step, setStep] = useState(0);
  const [data, setData] = useState(null);
  const [kept, setKept] = useState(false);
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const start = async () => {
    try { setData(await api.recovery.begin()); setStep(1); } catch (e) { toast(e.message, 'error'); }
  };
  useEffect(() => () => { api.recovery.cancel().catch(() => {}); }, [api]);

  const confirm = async () => {
    setBusy(true);
    setErr('');
    try {
      const status = await api.recovery.confirm(data.positions.map((pos) => ({ pos, value: answers[pos] || '' })));
      toast('Wiederherstellungsschlüssel gespeichert', 'success');
      onDone && onDone(status);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const groups = data ? data.code.split('-') : [];
  return (
    <Modal title={renew ? 'Neuer Wiederherstellungsschlüssel' : 'Wiederherstellungsschlüssel'} onClose={onCancel} footer={(
      <>
        <button className="btn ghost" onClick={onCancel}>{step === 0 ? 'Später' : 'Abbrechen'}</button>
        {step === 0 && <button className="btn primary" onClick={start}><KeyRound size={15} />Schlüssel erstellen</button>}
        {step === 1 && <button className="btn primary" disabled={!kept} onClick={() => setStep(2)}>Weiter zur Kontrolle</button>}
        {step === 2 && <button className="btn primary" disabled={busy || data.positions.some((p) => (answers[p] || '').replace(/[\s-]/g, '').length !== 4)} onClick={confirm}><ShieldCheck size={15} />Bestätigen</button>}
      </>
    )}>
      <div className="modal-body">
        {step === 0 && (
          <>
            <p style={{ marginTop: 0 }}>Deine Daten sind verschlüsselt. Der Schlüssel dazu ist an dein Windows-Konto gebunden. Wird Windows neu aufgesetzt oder geht der PC kaputt, lassen sie sich ohne diesen Wiederherstellungsschlüssel nicht mehr öffnen – auch die automatischen Sicherungen nicht.</p>
            <ul className="sec-list">
              <li><ShieldCheck size={15} />Mit dem Schlüssel öffnest du deine Daten und jede automatische Sicherung auf jedem PC.</li>
              <li><ShieldCheck size={15} />Planwerk zeigt ihn nur jetzt an. Drucke ihn aus oder lege ihn in deinen Passwort-Manager.</li>
              {renew && <li><AlertTriangle size={15} />Der bisherige Schlüssel öffnet danach nur noch ältere Sicherungen.</li>}
            </ul>
          </>
        )}
        {step === 1 && data && (
          <>
            <div className="hint" style={{ marginBottom: 10 }}>Schreib ihn ab, drucke ihn aus oder kopiere ihn in deinen Passwort-Manager. Die Zwischenablage wird nach 60 Sekunden geleert.</div>
            <div className="recovery-code">{groups.map((g, i) => <span key={i}><small>{i + 1}</small>{g}</span>)}</div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => api.recovery.copy().then(() => toast('Kopiert – wird in 60 s aus der Zwischenablage gelöscht', 'success'))}><Copy size={15} />Kopieren</button>
              <button className="btn" onClick={() => window.print()}><Printer size={15} />Notfallblatt drucken</button>
            </div>
            <label className="row" style={{ marginTop: 16, cursor: 'pointer' }}>
              <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} style={{ accentColor: 'var(--gold)' }} />
              <span>Ich habe den Schlüssel sicher aufbewahrt (nicht nur auf diesem PC).</span>
            </label>
            <div className="print-sheet" aria-hidden>
              <h1>Planwerk – Notfallblatt</h1>
              <p>Wiederherstellungsschlüssel für deine Planwerk-Daten. Gut aufbewahren, nicht fotografieren und nicht per E-Mail versenden.</p>
              <div className="print-code">{data.code}</div>
              <p>Erstellt: {dateTime(Date.now())}</p>
              <p>So geht's: Planwerk starten → Einstellungen → Daten &amp; Sicherheit → «Wiederherstellen» → Datenordner oder Sicherung wählen → Schlüssel eingeben. Startet Planwerk mit dem Hinweis «Daten können nicht geöffnet werden», den Schlüssel dort eingeben.</p>
              <p className="print-foot">Planwerk · Sphere Interactive</p>
            </div>
          </>
        )}
        {step === 2 && data && (
          <>
            <div className="hint" style={{ marginBottom: 12 }}>Zur Kontrolle: Tippe diese Gruppen aus deiner Notiz ab (nicht vom Bildschirm).</div>
            <div className="recovery-check">
              {data.positions.map((pos) => (
                <label key={pos} className="field">
                  <span>Gruppe {pos + 1}</span>
                  <input className="input mono" maxLength={6} autoFocus={pos === data.positions[0]} value={answers[pos] || ''}
                    onChange={(e) => setAnswers({ ...answers, [pos]: e.target.value.toUpperCase() })}
                    onKeyDown={(e) => e.key === 'Enter' && confirm()} />
                </label>
              ))}
            </div>
            {err && <div className="hint" style={{ color: 'var(--danger)', marginTop: 8 }}>{err}</div>}
            <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => { setStep(1); setAnswers({}); setErr(''); }}>Schlüssel nochmals anzeigen</button>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Daten aus einem anderen Datenordner (alter PC) oder einer Sicherung holen. */
export function RestoreDialog({ onClose, preset = null }) {
  const { api, info, toast } = useApp();
  const [src, setSrc] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const siblings = (info && info.siblingFolders) || [];

  const pick = async (kind) => {
    setErr('');
    try { const r = await api.restore.pick(kind); if (r) setSrc(r); } catch (e) { setErr(e.message); }
  };
  const describe = async (p) => {
    setErr('');
    try { setSrc(await api.restore.describe(p)); } catch (e) { setErr(e.message); }
  };
  useEffect(() => { if (preset) describe(preset); }, [preset]); // eslint-disable-line

  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      await api.restore.run(src.path, code);
      toast('Daten wiederhergestellt', 'success');
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title="Daten wiederherstellen" onClose={onClose} footer={(
      <>
        <button className="btn ghost" onClick={onClose}>Abbrechen</button>
        {src && src.needs === 'code' && <button className="btn primary" disabled={busy || code.replace(/[\s-]/g, '').length !== 32} onClick={run}>{busy ? <RefreshCw size={15} className="spin" /> : <RotateCcw size={15} />}Wiederherstellen</button>}
      </>
    )}>
      <div className="modal-body">
        {!src && (
          <>
            <div className="hint" style={{ marginBottom: 12 }}>Hole deine Daten von einem alten PC oder aus einer automatischen Sicherung. Du brauchst dafür den Wiederherstellungsschlüssel. Der aktuelle Stand wird nicht gelöscht, sondern beiseitegelegt.</div>
            {siblings.map((s) => (
              <button key={s.path} className="side-btn" style={{ padding: 12, marginBottom: 8 }} onClick={() => describe(s.path)}>
                <Laptop size={18} color="var(--gold-text)" /><span><b style={{ display: 'block', color: 'var(--text)' }}>{s.name}</b><span className="hint">Datenordner eines anderen PCs im Planwerk-Ordner</span></span>
              </button>
            ))}
            <button className="side-btn" style={{ padding: 12, marginBottom: 8 }} onClick={() => pick('folder')}>
              <FolderOpen size={18} /><span><b style={{ display: 'block', color: 'var(--text)' }}>Datenordner wählen…</b><span className="hint">z. B. «Planwerk-Daten\ALTER-PC-name» oder eine Kopie vom NAS</span></span>
            </button>
            <button className="side-btn" style={{ padding: 12 }} onClick={() => pick('file')}>
              <FileArchive size={18} /><span><b style={{ display: 'block', color: 'var(--text)' }}>Automatische Sicherung wählen…</b><span className="hint">Datei «planwerk-JJJJ-MM-TT.sbk» aus dem Ordner «backups»</span></span>
            </button>
          </>
        )}
        {src && (
          <>
            <div className="code-box"><span className="mono" style={{ flex: 1 }}>{src.path}</span><button className="btn sm" onClick={() => { setSrc(null); setCode(''); }}>Ändern</button></div>
            {src.kind === 'bundle' && <div className="hint">Sicherung vom {dateTime(src.createdAt)} · {src.counts.projects} Projekte · {src.counts.notes} Notizen{src.workspace ? ` · «${src.workspace}»` : ''}</div>}
            {src.needs === 'code' && (
              <div className="field" style={{ marginTop: 12 }}>
                <label>Wiederherstellungsschlüssel</label>
                <input className="input mono" autoFocus placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && run()} />
              </div>
            )}
            {src.needs === 'password' && <div className="hint" style={{ marginTop: 12 }}>Passwort-Sicherungen öffnest du unter «Sicherung wiederherstellen».</div>}
          </>
        )}
        {err && <div className="hint" style={{ color: 'var(--danger)', marginTop: 10 }}>{err}</div>}
      </div>
    </Modal>
  );
}

/** Start ohne lesbare Daten (z. B. nach neuem Windows): entsperren, wiederherstellen oder neu beginnen. */
export function LockedScreen() {
  const { api, info, refreshInfo } = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [restore, setRestore] = useState(false);
  const l = info.locked;
  const unlock = async () => {
    setBusy(true);
    setErr('');
    try { await api.recovery.unlock(code); await refreshInfo(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="onboard drag" data-theme="dark">
      <div className="onboard-card no-drag" style={{ width: 560, maxWidth: 'calc(100vw - 32px)', textAlign: 'left' }}>
        <span className="logo-mark lg" style={{ margin: '0 auto 8px' }} />
        <h1 style={{ textAlign: 'center' }}>Daten können nicht geöffnet werden</h1>
        <p>{l.reason === 'key'
          ? 'Der Schlüssel dieses Datenordners gehört zu einem anderen Windows-Konto oder PC – zum Beispiel nach einer Neuinstallation von Windows.'
          : `Beim Öffnen ist ein Fehler aufgetreten: ${l.message}`}</p>
        <div className="code-box"><span className="mono" style={{ fontSize: 12 }}>{l.dataDir}</span></div>
        {l.hasRecovery ? (
          <>
            <div className="field" style={{ marginTop: 14 }}>
              <label>Wiederherstellungsschlüssel</label>
              <input className="input mono" autoFocus placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && unlock()} />
            </div>
            <button className="btn primary lg block" disabled={busy || code.replace(/[\s-]/g, '').length !== 32} onClick={unlock}>
              {busy ? <RefreshCw size={16} className="spin" /> : <KeyRound size={16} />}Entsperren
            </button>
          </>
        ) : (
          <div className="hint" style={{ marginTop: 12 }}>Für diesen Ordner wurde kein Wiederherstellungsschlüssel eingerichtet. Öffne die Daten auf dem ursprünglichen PC und exportiere dort eine Sicherung.</div>
        )}
        {err && <div className="hint" style={{ color: 'var(--danger)', marginTop: 10 }}>{err}</div>}
        <div className={cls('row')} style={{ marginTop: 18, justifyContent: 'space-between' }}>
          <button className="btn ghost sm" onClick={() => setRestore(true)}><RotateCcw size={14} />Aus Sicherung / anderem Ordner</button>
          <button className="btn ghost sm" onClick={() => api.recovery.fresh().then((ok) => ok && refreshInfo())}>Neu beginnen</button>
          <button className="btn ghost sm" onClick={() => api.quit()}><LogOut size={14} />Beenden</button>
        </div>
      </div>
      {restore && <RestoreDialog onClose={() => setRestore(false)} />}
    </div>
  );
}
