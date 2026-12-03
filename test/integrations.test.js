'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Integrations, buildIcs, buildOrbitFeed, linkCode, seal, open, parseAppUrl } = require('../electron/integrations');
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
  assert.match(ics, new RegExp(`URL:planwerk://oeffnen\\?projekt=${pid}`));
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

test('planwerk://-Links öffnen nur harmlose Absichten', () => {
  const t = parseAppUrl('planwerk://aufgabe?titel=Offerte%20K%C3%BCche&notiz=Bitte%20bis%20Freitag&quelle=mail&link=javascript:alert(1)');
  assert.deepStrictEqual(t, { type: 'task', title: 'Offerte Küche', description: 'Bitte bis Freitag', source: 'mail', link: '' });
  assert.deepStrictEqual(parseAppUrl('planwerk://oeffnen?projekt=p_abc&aufgabe=t_123'), { type: 'open-task', taskId: 't_123', projectId: 'p_abc' });
  assert.strictEqual(parseAppUrl('planwerk://oeffnen?aufgabe=../../x'), null);
  assert.strictEqual(parseAppUrl('planwerk://aufgabe?titel='), null);
  assert.strictEqual(parseAppUrl('https://evil.example'), null);
  assert.strictEqual(parseAppUrl('planwerk://192.168.1.20:47800/?fp=abc&code=xyz').type, 'connect');
  assert.strictEqual(parseAppUrl('planwerk://loeschen?alles=1'), null);
});
