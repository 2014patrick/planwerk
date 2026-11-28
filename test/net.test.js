'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Workspace, createWorkspaceData } = require('../electron/model');
const { HostServer } = require('../electron/host');
const { pair, RemoteWorkspace } = require('../electron/client');
const { generateHostCertificate, buildConnectionString } = require('../electron/net-util');

const PORT = 47911;

async function setup({ approve = true, requireApproval = true } = {}) {
  const data = createWorkspaceData('Patrick');
  data.settings.requireApproval = requireApproval;
  let host;
  const ws = new Workspace(data, {
    onChange: (aff) => host && host.broadcast(aff),
    isOnline: (id) => host && host.isOnline(id),
  });
  const cert = await generateHostCertificate();
  const joins = [];
  host = new HostServer({
    workspace: ws,
    appVersion: 'test',
    onJoinRequest: async (req) => { joins.push(req); return approve; },
  });
  await host.start({ port: PORT, key: cert.key, cert: cert.cert });
  return { ws, host, cert, joins };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return true; await wait(20); }
  throw new Error('timeout');
};

test('Koppeln, Freigabe, Live-Sync und Rechte', async () => {
  const { ws, host, cert, joins } = await setup();
  try {
    const inv = ws.createInvite('editor');
    const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: inv.token, name: 'Test' });
    let pending = false;
    const profile = await pair({ connectionString: code, userName: 'Max', deviceName: 'Laptop', onPending: () => { pending = true; } });
    assert.ok(pending, 'Bestätigung wurde angefragt');
    assert.equal(joins[0].userName, 'Max');
    assert.ok(profile.deviceId && profile.secret);

    // Code ist einmalig
    await assert.rejects(pair({ connectionString: code, userName: 'Eve', deviceName: 'X' }), /ungültig|benutzt/);

    const remote = new RemoteWorkspace(profile);
    remote.start();
    await until(() => remote.status === 'online');
    assert.equal(Object.keys(remote.view.projects).length, 0, 'ohne Freigabe sieht das Gerät nichts');

    // Host gibt ein Projekt frei → Gerät erhält es live
    const owner = ws.ownerActor();
    const pid = Object.values(ws.data.projects).find((p) => !p.inbox).id;
    ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'all' } }, owner);
    await until(() => remote.view.projects[pid]);

    // Gerät erstellt eine Aufgabe → beim Host vorhanden
    const res = await remote.op({ type: 'task.create', projectId: pid, title: 'Vom Laptop' });
    assert.ok(ws.data.projects[pid].tasks[res.id]);
    await until(() => remote.view.projects[pid].tasks[res.id]);

    // Eingang (privat) bleibt unsichtbar und unerreichbar
    const inbox = Object.values(ws.data.projects).find((p) => p.inbox);
    await assert.rejects(remote.op({ type: 'task.create', projectId: inbox.id, title: 'hack' }), /nicht gefunden/);
    // Freigaben ändern darf nur der Host
    await assert.rejects(remote.op({ type: 'project.setAccess', projectId: pid, access: { mode: 'all' } }), /Nur der Host/);

    // Rolle auf Leser → Schreiben verboten
    ws.updateDevice(profile.deviceId, { role: 'viewer' });
    await assert.rejects(remote.op({ type: 'task.create', projectId: pid, title: 'x' }), /Leserechte/);

    // Freigabe entziehen → Projekt verschwindet beim Gerät
    ws.apply({ type: 'project.setAccess', projectId: pid, access: { mode: 'private' } }, owner);
    await until(() => !remote.view.projects[pid]);

    // Gerät entfernen → Verbindung wird getrennt, kein Wiederverbinden
    ws.removeDevice(profile.deviceId);
    host.disconnectDevice(profile.deviceId);
    await until(() => remote.status === 'error');
    assert.match(remote.error, /entfernt|berechtigt/);
    remote.stop();
  } finally {
    await host.stop();
  }
});

test('Abgelehnte Beitrittsanfrage', async () => {
  const { ws, host, cert } = await setup({ approve: false });
  try {
    const inv = ws.createInvite('editor');
    const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: inv.token });
    await assert.rejects(pair({ connectionString: code, userName: 'Max', deviceName: 'Laptop' }), /abgelehnt/);
    assert.equal(Object.keys(ws.data.devices).length, 0);
  } finally {
    await host.stop();
  }
});

test('Falscher Fingerabdruck (Man-in-the-Middle) wird blockiert', async () => {
  const { ws, host } = await setup();
  try {
    const other = await generateHostCertificate();
    const inv = ws.createInvite('editor');
    const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: other.fingerprint, invite: inv.token });
    await assert.rejects(pair({ connectionString: code, userName: 'Max', deviceName: 'Laptop' }), /Fingerabdruck/);
    // Einladung wurde NICHT verbraucht – es wurde gar nichts gesendet
    assert.equal(ws.listInvites().length, 1);
  } finally {
    await host.stop();
  }
});

test('Gesperrt nach wiederholten Fehlversuchen', async () => {
  const { host, cert } = await setup();
  try {
    for (let i = 0; i < 5; i++) {
      const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: 'falscherCode' + i + 'xxxx' });
      await assert.rejects(pair({ connectionString: code, userName: 'Eve', deviceName: 'X' }));
    }
    assert.ok(host.isBanned('127.0.0.1'));
  } finally {
    await host.stop();
  }
});

test('Gestohlenes Gerätegeheimnis ohne passende Daten scheitert', async () => {
  const { ws, host, cert } = await setup({ requireApproval: false });
  try {
    const inv = ws.createInvite('editor');
    const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: inv.token });
    const profile = await pair({ connectionString: code, userName: 'Max', deviceName: 'Laptop' });
    const fake = new RemoteWorkspace({ ...profile, secret: 'A'.repeat(43) });
    fake.start();
    await until(() => fake.status === 'error');
    fake.stop();
  } finally {
    await host.stop();
  }
});

test('Ausgetauschtes Host-Zertifikat nach dem Koppeln wird erkannt', async () => {
  const { ws, host, cert } = await setup({ requireApproval: false });
  const inv = ws.createInvite('editor');
  const code = buildConnectionString({ host: '127.0.0.1', port: PORT, fingerprint: cert.fingerprint, invite: inv.token });
  const profile = await pair({ connectionString: code, userName: 'Max', deviceName: 'Laptop' });
  await host.stop();
  // Angreifer startet einen eigenen "Host" auf derselben Adresse
  const evil = await generateHostCertificate();
  const fake = new HostServer({ workspace: ws, appVersion: 'evil', onJoinRequest: async () => true });
  await fake.start({ port: PORT, key: evil.key, cert: evil.cert });
  try {
    const remote = new RemoteWorkspace(profile);
    remote.start();
    await until(() => remote.status === 'error', 5000);
    assert.match(remote.error, /Zertifikat/);
    remote.stop();
  } finally {
    await fake.stop();
  }
});
