'use strict';
/**
 * Planwerk im Verbund der Sphere-Apps (gemeinsamer Kern: vendor/sphere-core/electron/suite).
 *
 *  - Links «planwerk://aufgabe» und «planwerk://oeffnen» (v2, auch die alten v1-Links von Planwerk 1.x und
 *    Mail): der Kern prüft sie streng; Planwerk macht daraus nur Absichten für die Oberfläche. Eine Aufgabe
 *    öffnet die Schnell-Erfassung (vorausgefüllt – angelegt wird erst mit «Hinzufügen»), «oeffnen» zeigt
 *    eine Aufgabe an (harmlos).
 *  - Team-Einladungen «planwerk://<adresse>:<port>/?fp=…&code=…» prüft Planwerk weiter selbst
 *    (wie beim Einfügen des Codes in den Einstellungen).
 *  - «Termin in Zenit»: Werte für zenit://termin aus einer Aufgabe – Zenit öffnet einen vorausgefüllten
 *    Termin, gespeichert wird erst dort.
 */
const vb = require('../vendor/sphere-core/electron/suite/index.cjs');
const { parseConnectionString } = require('./net-util');

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Geprüfte Absicht des Verbunds → Absicht für die Oberfläche (oder null). */
function intentFromAbsicht(a) {
  if (!a || a.app !== 'planwerk') return null;
  const w = a.werte || {};
  if (a.aktion === 'aufgabe') {
    return {
      type: 'task',
      title: w.titel,
      description: w.notiz || '',
      link: w.link || '',
      due: w.faellig || null,
      source: a.quelle || '',
      hint: vb.absichtBeschreiben(a),
    };
  }
  if (a.aktion === 'oeffnen') return { type: 'open-task', taskId: w.aufgabe, projectId: w.projekt || null };
  return null;
}

/**
 * Absichten aus einer Befehlszeile (erster Start, zweite Instanz, Protokoll «"Planwerk.exe" -- "%1"»).
 * Ergebnis { intents, fehler } – Fehler ohne Link-Inhalt (der kann privat sein, z. B. ein E-Mail-Betreff).
 */
function intentsFromArgv(argv) {
  const intents = [];
  const r = vb.absichtenAusArgv(argv, { app: 'planwerk' });
  for (const a of r.absichten) {
    const i = intentFromAbsicht(a);
    if (i) intents.push(i);
  }
  let einladungen = 0;
  for (const raw of vb.linkArgumente(argv, ['planwerk'])) {
    if (raw.length > 600) continue;
    try {
      parseConnectionString(raw);
      intents.push({ type: 'connect', code: raw.trim() });
      einladungen++;
    } catch { /* kein Einladungscode */ }
  }
  // Ein Einladungscode ist für die strenge Link-Prüfung «nicht lesbar» (Adresse mit Port) – nicht als Fehler melden
  let uebrig = einladungen;
  const fehler = r.fehler.filter((f) => !(f.code === 'format' && uebrig-- > 0));
  return { intents, fehler };
}

/** Aufgabe in Arbeitsbereichs-Daten oder einer Ansicht ({ projects: { id: { tasks } } }) suchen. */
function findTask(data, projectId, taskId) {
  if (!data || !data.projects || typeof taskId !== 'string' || !ID_RE.test(taskId)) return null;
  const p = typeof projectId === 'string' && Object.prototype.hasOwnProperty.call(data.projects, projectId) ? data.projects[projectId] : null;
  if (p && p.tasks && Object.prototype.hasOwnProperty.call(p.tasks, taskId)) return { project: p, task: p.tasks[taskId] };
  for (const q of Object.values(data.projects)) {
    if (q && q.tasks && Object.prototype.hasOwnProperty.call(q.tasks, taskId)) return { project: q, task: q.tasks[taskId] };
  }
  return null;
}

/**
 * Werte für zenit://termin aus einer Aufgabe: Titel, Fälligkeit (mit Uhrzeit, sonst ganztägig), Projekt und
 * Beschreibung als Notiz, Rückverweis planwerk://oeffnen (nur im lokalen Arbeitsbereich – Aufgaben eines Hosts
 * lassen sich darüber nicht öffnen). Der Verbund bereinigt, kürzt und prüft alles nochmals (linkBauen).
 */
function terminWerte(task, project, { lokal = true } = {}) {
  const werte = { titel: String((task && task.title) || 'Aufgabe').slice(0, 300), quelle: 'planwerk' };
  if (typeof task.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(task.due)) {
    if (typeof task.time === 'string' && /^\d{2}:\d{2}$/.test(task.time)) werte.beginn = `${task.due}T${task.time}`;
    else {
      werte.beginn = task.due;
      werte.ganztag = true;
    }
  }
  const notiz = [`Aus Planwerk – Projekt «${project.inbox ? 'Eingang' : project.title}»`];
  if (typeof task.description === 'string' && task.description.trim()) notiz.push(task.description.trim().slice(0, 2000));
  werte.notiz = notiz.join('\n\n');
  if (lokal && ID_RE.test(String(task.id)) && ID_RE.test(String(project.id))) {
    try {
      werte.link = vb.linkBauen('planwerk', 'oeffnen', { aufgabe: task.id, projekt: project.id });
    } catch { /* ohne Rückverweis */ }
  }
  return werte;
}

module.exports = { intentFromAbsicht, intentsFromArgv, findTask, terminWerte };
