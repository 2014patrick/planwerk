'use strict';
// Planwerk im Verbund der Sphere-Apps: Links (v2 und die alten v1-Links), Team-Einladungen, «Termin in Zenit»,
// Anmeldung/Protokoll (Einbau), Deinstallation, Paketinhalt.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vb = require('../vendor/sphere-core/electron/suite/index.cjs');
const { intentFromAbsicht, intentsFromArgv, findTask, terminWerte } = require('../electron/verbund');
const { buildConnectionString } = require('../electron/net-util');
const { Workspace, createWorkspaceData, repairWorkspace } = require('../electron/model');
const { checkFiles, REQUIRED } = require('../scripts/check-package');

const ROOT = path.resolve(__dirname, '..');
const EXE = 'C:\\Users\\Anna\\AppData\\Local\\Programs\\planwerk\\Planwerk.exe';
const argv = (...links) => [EXE, '--', ...links];

test('Aufgabe aus Mail 1.1 (Link v2 vom Verbund gebaut) → vorausgefüllte Schnell-Erfassung', () => {
  const link = vb.linkBauen('planwerk', 'aufgabe', {
    titel: 'Offerte Küche Müller', notiz: 'Aus Mail von Max <max@example.ch>\n\nBitte bis Freitag', faellig: '2026-12-11', quelle: 'mail',
  });
  const { intents, fehler } = intentsFromArgv(argv(link));
  assert.deepStrictEqual(fehler, []);
  assert.strictEqual(intents.length, 1);
  const i = intents[0];
  assert.strictEqual(i.type, 'task');
  assert.strictEqual(i.title, 'Offerte Küche Müller');
  assert.strictEqual(i.description, 'Aus Mail von Max <max@example.ch>\n\nBitte bis Freitag');
  assert.strictEqual(i.due, '2026-12-11');
  assert.strictEqual(i.source, 'mail');
  assert.match(i.hint, /laut Link aus Mail/);
});

test('Alte v1-Links (Planwerk 1.x, Mail 1.0) werden weiter gelesen – nachsichtig wie bisher', () => {
  const { intents, fehler } = intentsFromArgv(argv(
    'planwerk://aufgabe?titel=Offerte%20K%C3%BCche&notiz=Bitte%20bis%20Freitag&quelle=mail&link=javascript:alert(1)',
    'planwerk://task?title=Alt&description=Text&source=zenit',
    'planwerk://oeffnen?projekt=p_abc&aufgabe=t_123',
    'planwerk://open?task=t_9',
  ));
  assert.deepStrictEqual(fehler, []);
  assert.deepStrictEqual(intents.map((x) => x.type), ['task', 'task', 'open-task', 'open-task']);
  assert.strictEqual(intents[0].title, 'Offerte Küche');
  assert.strictEqual(intents[0].link, '', 'javascript: fällt weg');
  assert.strictEqual(intents[1].description, 'Text');
  assert.strictEqual(intents[1].source, 'zenit');
  assert.deepStrictEqual(intents[2], { type: 'open-task', taskId: 't_123', projectId: 'p_abc' });
  assert.deepStrictEqual(intents[3], { type: 'open-task', taskId: 't_9', projectId: null });
});

test('Team-Einladung planwerk://<adresse>:<port>/?fp=…&code=… → eigene Prüfung, kein Fehler', () => {
  const code = buildConnectionString({ host: '192.168.1.20', port: 47800, fingerprint: Array(32).fill('AB').join(':'), invite: 'abcdefghijKLMNOP_123', name: 'Büro' });
  const { intents, fehler } = intentsFromArgv(argv(code));
  assert.deepStrictEqual(fehler, []);
  assert.deepStrictEqual(intents, [{ type: 'connect', code }]);
  // kaputte Einladung: weder Absicht noch Absturz
  assert.deepStrictEqual(intentsFromArgv(argv('planwerk://192.168.1.20:47800/?fp=abc&code=x')).intents, []);
});

test('Ungültige und fremde Links: nichts ausgeführt, Fehler ohne Link-Inhalt', () => {
  const geheim = 'Lohnliste%20Geheim';
  const { intents, fehler } = intentsFromArgv(argv(
    `planwerk://aufgabe?v=2&titel=${geheim}&anhang=C:\\x.pdf`, // unbekanntes Feld (v2 streng)
    'planwerk://loeschen?v=2&alles=1', // unbekannte Aktion
    'planwerk://aufgabe?v=3&titel=Neu', // neuere Version
    'planwerk://oeffnen?v=2&aufgabe=../../x',
    'zenit://termin?v=2&titel=Nicht%20f%C3%BCr%20Planwerk',
    'https://evil.example/planwerk://aufgabe?titel=x',
  ));
  assert.deepStrictEqual(intents, []);
  assert.ok(fehler.length >= 4);
  for (const f of fehler) assert.ok(!f.meldung.includes('Lohnliste') && !f.meldung.includes('Geheim'), f.meldung);
  assert.ok(fehler.some((f) => f.code === 'version' && /aktualisieren/.test(f.meldung)));
  // Schalter nach dem Link und Programmpfad werden nie als Link gelesen
  assert.deepStrictEqual(intentsFromArgv([EXE, '--inspect', '--', '--gpu-launcher=calc']).intents, []);
});

test('Unsichtbare Steuerzeichen (Bidi, Null-Breite) werden aus Titeln entfernt; höchstens 5 Links pro Aufruf', () => {
  const t = encodeURIComponent('Rechnung\u202Efdp.exe\u200B');
  const { intents } = intentsFromArgv(argv(`planwerk://aufgabe?v=2&titel=${t}`));
  assert.strictEqual(intents[0].title, 'Rechnungfdp.exe');
  const viele = Array.from({ length: 9 }, (_, n) => `planwerk://aufgabe?v=2&titel=A${n}`);
  assert.strictEqual(intentsFromArgv(argv(...viele)).intents.length, 5);
});

test('intentFromAbsicht nimmt nur Planwerk-Absichten', () => {
  assert.strictEqual(intentFromAbsicht(null), null);
  assert.strictEqual(intentFromAbsicht({ app: 'zenit', aktion: 'termin', werte: { titel: 'x' } }), null);
  assert.strictEqual(intentFromAbsicht({ app: 'planwerk', aktion: 'loeschen', werte: {} }), null);
});

function sample() {
  const ws = new Workspace(repairWorkspace(createWorkspaceData('Anna')));
  const o = ws.ownerActor();
  const pid = ws.apply({ type: 'project.create', title: 'EFH Müller, Oensingen', template: 'simple' }, o).result.id;
  const t1 = ws.apply({ type: 'task.create', projectId: pid, title: 'Baustellensitzung', due: '2026-12-08', time: '14:30', description: 'Pläne mitnehmen' }, o).result.id;
  const t2 = ws.apply({ type: 'task.create', projectId: pid, title: 'SiNa übergeben', due: '2026-12-10' }, o).result.id;
  const t3 = ws.apply({ type: 'task.create', projectId: pid, title: 'Ohne Datum' }, o).result.id;
  return { ws, pid, t1, t2, t3 };
}

test('«Termin in Zenit»: Werte aus der Aufgabe, gültiger Link v2 für Zenit, Rückverweis harmlos', () => {
  const { ws, pid, t1, t2, t3 } = sample();
  const f1 = findTask(ws.data, pid, t1);
  const w1 = terminWerte(f1.task, f1.project);
  assert.strictEqual(w1.titel, 'Baustellensitzung');
  assert.strictEqual(w1.beginn, '2026-12-08T14:30');
  assert.strictEqual(w1.ganztag, undefined);
  assert.strictEqual(w1.notiz, 'Aus Planwerk – Projekt «EFH Müller, Oensingen»\n\nPläne mitnehmen');
  assert.strictEqual(w1.quelle, 'planwerk');
  const back = vb.linkLesen(w1.link, { app: 'planwerk' });
  assert.strictEqual(back.harmlos, true);
  assert.deepStrictEqual({ ...back.werte }, { aufgabe: t1, projekt: pid });
  // Zenit nimmt den gebauten Link an (Rundlauf über den Verbund)
  const z1 = vb.linkLesen(vb.linkBauen('zenit', 'termin', w1), { app: 'zenit' });
  assert.strictEqual(z1.werte.beginn, '2026-12-08T14:30');
  assert.strictEqual(z1.werte.link, w1.link);
  assert.strictEqual(z1.quelle, 'planwerk');
  // nur Datum → ganztägig
  const f2 = findTask(ws.data, pid, t2);
  const z2 = vb.linkLesen(vb.linkBauen('zenit', 'termin', terminWerte(f2.task, f2.project)), { app: 'zenit' });
  assert.strictEqual(z2.werte.beginn, '2026-12-10');
  assert.strictEqual(z2.werte.ganztag, true);
  // ohne Datum → nur Titel (Datum wählt man in Zenit)
  const f3 = findTask(ws.data, pid, t3);
  const w3 = terminWerte(f3.task, f3.project);
  assert.strictEqual(w3.beginn, undefined);
  assert.ok(vb.linkBauen('zenit', 'termin', w3));
  // Aufgabe eines Hosts: kein Rückverweis (planwerk://oeffnen gilt nur lokal)
  assert.strictEqual(terminWerte(f1.task, f1.project, { lokal: false }).link, undefined);
  // Eingang heisst «Eingang»
  const inbox = Object.values(ws.data.projects).find((p) => p.inbox);
  assert.match(terminWerte({ id: 't_x', title: 'x' }, inbox).notiz, /Projekt «Eingang»/);
});

test('«Termin in Zenit»: sehr lange Texte werden gekürzt, der Link bleibt gültig', () => {
  const task = { id: 't_lang', title: 'T'.repeat(500), description: 'Ä'.repeat(9000), due: '2026-12-31', time: '23:59' };
  const w = terminWerte(task, { id: 'p_lang', title: 'Projekt', inbox: false });
  assert.ok(w.titel.length <= 300);
  const link = vb.linkBauen('zenit', 'termin', w);
  assert.ok(link.length <= vb.MAX_LINK);
  assert.strictEqual(vb.linkLesen(link, { app: 'zenit' }).werte.beginn, '2026-12-31T23:59');
});

test('findTask: nur echte Kennungen, auch im anderen Projekt, nie über den Prototyp', () => {
  const { ws, pid, t1 } = sample();
  const other = Object.values(ws.data.projects).find((p) => p.id !== pid);
  assert.strictEqual(findTask(ws.data, other.id, t1).task.title, 'Baustellensitzung', 'auch wenn das Projekt nicht stimmt');
  assert.strictEqual(findTask(ws.data, pid, '../x'), null);
  assert.strictEqual(findTask(ws.data, '__proto__', 'constructor'), null);
  assert.strictEqual(findTask(null, pid, t1), null);
});

test('Link-Protokoll: Befehl «"<exe>" -- "%1"»; Deinstallation entfernt nur den eigenen Eintrag, nie beim Update', () => {
  assert.strictEqual(vb.protokollBefehl(EXE), `"${EXE}" -- "%1"`);
  const nsh = fs.readFileSync(path.join(ROOT, 'build', 'installer.nsh'), 'utf8');
  assert.match(nsh, /!macro customUnInstall/);
  assert.ok(nsh.includes(`'"$INSTDIR\\Planwerk.exe" -- "%1"'`), 'vergleicht mit dem Befehl des Verbunds');
  assert.match(nsh, /\$\{ifNot\} \$\{isUpdated\}/);
  assert.match(nsh, /DeleteRegKey HKCU "Software\\Classes\\planwerk"/);
  assert.ok(!/[^\x00-\x7F]/.test(nsh), 'nur ASCII (NSIS)');
  const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
  assert.match(yml, /include: build\/installer\.nsh/);
});

test('Einbau: Anmeldung mit aufgabe/oeffnen, Protokoll über den Verbund, keine eigene Linkprüfung mehr', () => {
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(main, /aktionen: \['aufgabe', 'oeffnen'\]/);
  assert.match(main, /verbund\.protokoll\(app\)/);
  assert.match(main, /verbund\.anmelden\(\)/);
  assert.match(main, /verbund\.ipcEinrichten\(ipcMain, \{ erlaubt: isTrusted \}\)/);
  assert.doesNotMatch(main, /parseAppUrl|setAsDefaultProtocolClient/);
  // Variante nur über detectMode (geerbtes PORTABLE_EXECUTABLE_FILE zählt nicht)
  assert.doesNotMatch(main, /process\.env\.PORTABLE_EXECUTABLE/);
  assert.match(main, /upd\.detectMode\(/);
  const integ = fs.readFileSync(path.join(ROOT, 'electron', 'integrations.js'), 'utf8');
  assert.doesNotMatch(integ, /parseAppUrl/);
});

test('Paket: Kern-Teile im files-Eintrag, Prüfskript erkennt verbotene Dateien', () => {
  const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n'); // Windows-Checkout: CRLF
  for (const p of ['vendor/sphere-core/electron/update/**', 'vendor/sphere-core/electron/vault/**', 'vendor/sphere-core/electron/suite/**', 'vendor/sphere-core/design/tokens.cjs', 'vendor/sphere-core/design/darstellung.mjs']) {
    assert.ok(yml.includes(`  - ${p}\n`), p);
  }
  const eintraege = yml.split('\n').filter((l) => /^\s+- /.test(l)).join('\n'); // ohne Kommentare
  assert.doesNotMatch(eintraege, /vendor\/sphere-core\/\*\*|vendor\/sphere-core\/(ci|scripts)|SPHERE-CORE/);
  const ok = [...REQUIRED, 'node_modules/ws/README.md'];
  assert.deepStrictEqual(checkFiles(ok), []);
  const bad = checkFiles([...REQUIRED.filter((f) => !f.includes('vault')), 'docs/plan.md', 'NOTIZEN.md', 'vendor/sphere-core/scripts/sync.mjs', 'vendor/sphere-core/SPHERE-CORE.json', 'test/x.js', 'x.pem']);
  assert.ok(bad.some((p) => /fehlt: vendor\/sphere-core\/electron\/vault/.test(p)));
  for (const w of ['docs/plan.md', 'NOTIZEN.md', 'sync.mjs', 'SPHERE-CORE.json', 'test/x.js', 'x.pem']) assert.ok(bad.some((p) => p.includes(w)), w);
});

test('Zentrale App-Liste (Verbund 1.2) und Personalisierung im Hauptprozess', () => {
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  // App-Liste nur mit automatischen Updates, mit der Update-Prüfung, nur GitHub, Grösse begrenzt
  assert.match(main, /if \(localState && localState\.ui\.autoUpdate === false\) return;\s*katalogHolen\(\);/);
  const holen = main.slice(main.indexOf('function katalogHolen()'), main.indexOf('function createUpdater('));
  assert.match(holen, /vb\s*\.katalogAktualisieren\(\{/);
  assert.match(holen, /KATALOG_HOSTS\.includes\(h\.hostname\)/);
  assert.match(holen, /pruefe\(r\.url \|\| url\)/);
  assert.match(holen, /b\.length > maxBytes/);
  // Darstellung nur geprüft gespeichert, Fensterknöpfe zoomen mit (Kern Design 1.2.1)
  assert.match(main, /localState\.ui\.darstellung = darstellungKern\.darstellungPruefen\(neu\)/);
  assert.match(main, /titelleisteHoehe\(40, darstellung\(\)\)/);
  assert.doesNotMatch(main, /height: 40 \}/);
  const css = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /padding: 0 148px 0 24px|padding: 10px 148px 10px 20px/, 'Platz für die Fensterknöpfe mit --sph-zoom');
});
