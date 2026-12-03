// Schnell-Erfassung: Datum, Wiederholung, Uhrzeit – inkl. der Fehler aus dem Review vom 03.12.2026.
import test from 'node:test';
import assert from 'node:assert';
import { parseQuickAdd, todayStr, addDays, parseDate } from '../src/util.js';

const today = todayStr();
const next = (wd) => addDays(today, (wd - parseDate(today).getDay() + 7) % 7);

test('«jeden Montag» wird wöchentlich ab dem nächsten Montag', () => {
  const r = parseQuickAdd('Rapport abgeben jeden Montag');
  assert.strictEqual(r.title, 'Rapport abgeben');
  assert.strictEqual(r.repeat, 'weekly');
  assert.strictEqual(r.due, next(1));
  assert.strictEqual(parseDate(r.due).getDay(), 1);
  const f = parseQuickAdd('Abfall raus jeden Freitag 7:00');
  assert.strictEqual(f.title, 'Abfall raus');
  assert.strictEqual(f.repeat, 'weekly');
  assert.strictEqual(parseDate(f.due).getDay(), 5);
  assert.strictEqual(f.time, '07:00');
  const m = parseQuickAdd('Sitzung montags');
  assert.strictEqual(m.title, 'Sitzung');
  assert.strictEqual(m.repeat, 'weekly');
});

test('Beträge mit Punkt sind keine Uhrzeit', () => {
  const r = parseQuickAdd('Kabel kaufen 3.50 CHF');
  assert.strictEqual(r.title, 'Kabel kaufen 3.50 CHF');
  assert.strictEqual(r.time, null);
  assert.strictEqual(r.due, null);
  assert.strictEqual(parseQuickAdd('Offerte 12.80 Fr. prüfen').time, null);
});

test('Uhrzeiten mit Punkt nur mit «um» oder «Uhr»', () => {
  assert.strictEqual(parseQuickAdd('Sitzung um 14.30').time, '14:30');
  assert.strictEqual(parseQuickAdd('Sitzung 9.15 Uhr').time, '09:15');
  assert.strictEqual(parseQuickAdd('Sitzung 14:30').time, '14:30');
  assert.strictEqual(parseQuickAdd('Sitzung um 8 Uhr').time, '08:00');
});

test('Bestehende Erkennung bleibt', () => {
  const r = parseQuickAdd('Offerte senden morgen 14:00 p1 #Kunden @Wichtig', {
    projects: [{ id: 'p1', title: 'Kunden' }], labels: [{ id: 'l1', name: 'Wichtig', color: 'rot' }],
  });
  assert.strictEqual(r.title, 'Offerte senden');
  assert.strictEqual(r.due, addDays(today, 1));
  assert.strictEqual(r.time, '14:00');
  assert.strictEqual(r.priority, 1);
  assert.strictEqual(r.projectId, 'p1');
  assert.deepStrictEqual(r.labelIds, ['l1']);
  assert.strictEqual(parseQuickAdd('Steuern 24.12.').due.slice(5), '12-24');
  assert.strictEqual(parseQuickAdd('Treffen am Montag').due, next(1) === today ? addDays(today, 7) : next(1));
  assert.strictEqual(parseQuickAdd('Wasser trinken täglich').repeat, 'daily');
});
