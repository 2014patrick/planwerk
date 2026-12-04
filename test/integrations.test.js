'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Integrations, buildIcs, buildOrbitFeed, zenitFeed, linkCode, seal, open } = require('../electron/integrations');
const vb = require('../vendor/sphere-core/electron/suite/index.cjs');
const { Workspace, createWorkspaceData, repairWorkspace } = require('../electron/model');

function sample() {
  const ws = new Workspace(repairWorkspace(createWorkspaceData('Patrick')));
  const o = ws.ownerActor();
  const pid = ws.apply({ type: 'project.create', title: 'EFH Müller; Oensingen', template: 'simple' }, o).result.id;
  ws.apply({ type: 'task.create', projectId: pid, title: 'SiNa übergeben, Kopie an VNB', due: '2026-12-10', priority: 1 }, o);
  ws.apply({ type: 'task.create', projectId: pid, title: 'Baustellensitzung', due: '2026-12-08', time: '14:30', repeat: 'weekly' }, o);
  ws.apply({ type: 'task.create', projectId: pid, title: 'Erledigt', due: '2026-12-08', done: true }, o);
  const dev = ws.addDevice({ name: 'L', userName: 'Max', role: 'editor' });
  const t = ws.apply({ type: 'task.create', projectId: pid, title: 'Für Max', due: '2026-12-09' }, o).result.id;
  ws.apply({ type: 'task.update', projectId: pid, taskId: t, patch: { assignees: [dev.deviceId] } }, o);
  return { ws, pid };
}

test('Fälligkeiten als iCalendar für Zenit', () => {
  const { ws, pid } = sample();
  const { ics, count } = buildIcs(ws.data);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.match(ics, /DTSTART;VALUE=DATE:20261210\r\nDTEND;VALUE=DATE:20261211/);
  assert.match(ics, /SUMMARY:P1 · SiNa übergeben\\, Kopie an VNB/);
  assert.match(ics, /RRULE:FREQ=WEEKLY/);
  assert.match(ics, /DTSTART:\d{8}T\d{6}Z\r\nDURATION:PT30M/);
  assert.ok(!/SUMMARY:Erledigt/.test(ics), 'erledigte nicht');
  assert.match(ics, /Projekt: EFH Müller\\; Oensingen/);
  // Rückverweis als harmloser Link v2 – Zenit prüft ihn mit dem Verbund und öffnet die Aufgabe in Planwerk
  const urls = ics.replace(/\r\n /g, '').split('\r\n').filter((l) => l.startsWith('URL:')).map((l) => l.slice(4));
  assert.strictEqual(urls.length, count);
  for (const u of urls) {
    assert.match(u, /^planwerk:\/\/oeffnen\?v=2&aufgabe=[A-Za-z0-9_-]+&projekt=[A-Za-z0-9_-]+$/);
    const a = vb.linkLesen(u, { app: 'planwerk' });
    assert.strictEqual(a.harmlos, true);
    assert.ok(ws.data.projects[a.werte.projekt].tasks[a.werte.aufgabe], 'Link zeigt auf eine echte Aufgabe');
  }
  assert.ok(urls.some((u) => u.endsWith(`&projekt=${pid}`)));
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `Zeile zu lang: ${line}`);
  const mine = buildIcs(ws.data, { onlyMine: true });
  assert.strictEqual(mine.count, count - 1, 'Aufgabe von Max fehlt bei «nur meine»');
  ws.apply({ type: 'project.update', projectId: pid, patch: { archived: true } }, ws.ownerActor());
  assert.ok(buildIcs(ws.data).count < count, 'archivierte Projekte nicht');
});

test('Verknüpfungsdatei: verschlüsselt, nur mit Code lesbar, nicht vertauschbar', () => {
  const key = crypto.randomBytes(32);
  const buf = seal(key, 'planwerk', 'zenit', { hallo: 'Welt' });
  assert.ok(!buf.includes(Buffer.from('Welt')));
  assert.deepStrictEqual(open(key, 'planwerk', 'zenit', buf), { hallo: 'Welt' });
  assert.throws(() => open(crypto.randomBytes(32), 'planwerk', 'zenit', buf));
  assert.throws(() => open(key, 'planwerk', 'orbit', buf), 'für Orbit gedachte Datei passt nicht für Zenit');
  assert.match(linkCode('zenit', key), /^SL1-ZENIT-([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
});

test('Verknüpfungen schreiben Dateien und lesen Orbit-Buchungen', () => {
  const { ws } = sample();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-link-'));
  let settings = {};
  const integ = new Integrations({ getSettings: () => settings, saveSettings: (s) => { settings = s; }, getData: () => ws.data, dir });
  integ.enable('zenit');
  integ.enable('orbit');
  const zkey = Buffer.from(settings.zenit.key, 'base64');
  const feed = open(zkey, 'planwerk', 'zenit', fs.readFileSync(path.join(dir, 'planwerk-zenit.slk')));
  assert.match(feed.ics, /BEGIN:VEVENT/);
  const okey = Buffer.from(settings.orbit.key, 'base64');
  const orbit = open(okey, 'planwerk', 'orbit', fs.readFileSync(path.join(dir, 'planwerk-orbit.slk')));
  assert.ok(orbit.tasks.length >= 3 && orbit.projects.length >= 2);
  const taskId = orbit.tasks[0].id;
  fs.writeFileSync(path.join(dir, 'orbit-planwerk.slk'), seal(okey, 'orbit', 'planwerk', { v: 1, at: new Date().toISOString(), bookings: { [taskId]: 135, '../böse': 5 }, capabilities: ['stempeln-url'] }));
  integ.readReplies();
  assert.deepStrictEqual(integ.orbitTimes, { [taskId]: 135 });
  assert.ok(integ.status().orbit.reply.capabilities.includes('stempeln-url'));
  const oldCode = integ.code('zenit');
  integ.renew('zenit');
  assert.notStrictEqual(integ.code('zenit'), oldCode);
  integ.disable('zenit');
  assert.ok(!fs.existsSync(path.join(dir, 'planwerk-zenit.slk')), 'ausgeschaltet → Datei weg');
  integ.close();
  assert.ok(buildOrbitFeed(ws.data).tasks.every((t) => !t.done));
});

test('Kanal Planwerk → Zenit: Format wie im Verbund (sphere-link v1), lesbar mit dem Kern und dem Code', () => {
  const { ws } = sample();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-zenit-'));
  let settings = {};
  const integ = new Integrations({ getSettings: () => settings, saveSettings: (x) => { settings = x; }, getData: () => ws.data, dir });
  integ.enable('zenit');
  // Zenit liest mit dem eingefügten Code (codeLesen) und kanalLesen – genau wie in docs/verbund.md beschrieben
  const { schluessel, ziel } = vb.codeLesen(` ${integ.code('zenit').toLowerCase().replace(/-/g, ' - ')} `, { ziel: 'zenit' });
  assert.strictEqual(ziel, 'zenit');
  const r = vb.kanalLesen({ ordner: dir, von: 'planwerk', an: 'zenit', schluessel });
  assert.strictEqual(r.ok, true, r.meldung);
  const inhalt = r.inhalt;
  assert.deepStrictEqual(Object.keys(inhalt).sort(), ['at', 'calendar', 'from', 'ics', 'to', 'v']);
  assert.strictEqual(inhalt.v, 1);
  assert.strictEqual(inhalt.from, 'planwerk');
  assert.strictEqual(inhalt.to, 'zenit');
  assert.deepStrictEqual(inhalt.calendar, { name: 'Planwerk', color: '#e8a530' });
  assert.ok(!Number.isNaN(Date.parse(inhalt.at)));
  assert.match(inhalt.ics, /^BEGIN:VCALENDAR\r\n[\s\S]*X-WR-CALNAME:Planwerk[\s\S]*END:VCALENDAR\r\n$/);
  // Datei byte-genau im Format sphere-link v1 («SLNK» 0x01, AAD sphere-link:v1:planwerk:zenit)
  const raw = fs.readFileSync(path.join(dir, 'planwerk-zenit.slk'));
  assert.ok(raw.subarray(0, 5).equals(Buffer.from([0x53, 0x4c, 0x4e, 0x4b, 0x01])));
  assert.throws(() => vb.oeffnen(schluessel, 'planwerk', 'orbit', raw), 'Richtung/Empfänger gehören zur Verschlüsselung');
  assert.deepStrictEqual(Object.keys(zenitFeed('X')).sort(), Object.keys(inhalt).sort());
  // Rückmeldung von Zenit: { v: 1, at, version } → Planwerk zeigt «gelesen»
  vb.kanalSchreiben({ ordner: dir, von: 'zenit', an: 'planwerk', schluessel, inhalt: { v: 1, at: new Date().toISOString(), version: '1.6.0' } });
  integ.readReplies();
  assert.strictEqual(integ.status().zenit.reply.version, '1.6.0');
  // Falscher Schlüssel / fremde Daten werden ignoriert
  vb.kanalSchreiben({ ordner: dir, von: 'zenit', an: 'planwerk', schluessel: crypto.randomBytes(32), inhalt: { v: 1, at: 'x', version: '9' } });
  integ.readReplies();
  assert.strictEqual(integ.status().zenit.reply, null);
  integ.close();
});

test('Verknüpfungsdateien bleiben byte-gleich zu Planwerk 1.2 (Kern = bisherige Funktionen)', () => {
  const key = crypto.randomBytes(32);
  // so hat Planwerk bis 1.2 versiegelt (electron/integrations.js, v1.2.0)
  const alt = (k, from, to, obj) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', k, iv);
    c.setAAD(Buffer.from(`sphere-link:v1:${from}:${to}`));
    const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj), 'utf8')), c.final()]);
    return Buffer.concat([Buffer.from('SLNK'), Buffer.from([1]), iv, c.getAuthTag(), ct]);
  };
  assert.deepStrictEqual(open(key, 'orbit', 'planwerk', alt(key, 'orbit', 'planwerk', { a: 'ä' })), { a: 'ä' });
  const neu = seal(key, 'planwerk', 'zenit', { b: 1 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, neu.subarray(5, 17));
  d.setAAD(Buffer.from('sphere-link:v1:planwerk:zenit'));
  d.setAuthTag(neu.subarray(17, 33));
  assert.deepStrictEqual(JSON.parse(Buffer.concat([d.update(neu.subarray(33)), d.final()]).toString()), { b: 1 });
  // Code wie bis 1.2: «SL1-ZENIT-» + Crockford-Base32 des Schlüssels in Vierergruppen
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let bits = 0; let value = 0; let b32 = '';
  for (const b of key) { value = (value << 8) | b; bits += 8; while (bits >= 5) { b32 += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) b32 += ALPHABET[(value << (5 - bits)) & 31];
  assert.strictEqual(linkCode('zenit', key), `SL1-ZENIT-${b32.match(/.{1,4}/g).join('-')}`);
});
