#!/usr/bin/env node
'use strict';
/**
 * Prüft vor dem Windows-Build, ob das GitHub-Secret UPDATE_SIGNING_KEY
 * vorhanden ist und zum öffentlichen Schlüssel in der App passt – damit ein
 * fehlendes oder falsches Secret nicht erst nach 20 Minuten Build auffällt.
 * Gibt nie etwas vom Schlüssel aus. Nur Node-Bordmittel, keine npm-Pakete.
 */
const crypto = require('crypto');
const publicKeyPem = require('../electron/update-key');

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const pem = process.env.UPDATE_SIGNING_KEY || '';
if (!pem.includes('PRIVATE KEY')) fail('Secret UPDATE_SIGNING_KEY fehlt (Settings → Secrets and variables → Actions).');

let privateKey;
try { privateKey = crypto.createPrivateKey(pem); } catch { fail('UPDATE_SIGNING_KEY ist kein gültiger privater Schlüssel.'); }
if (privateKey.asymmetricKeyType !== 'ed25519') fail('UPDATE_SIGNING_KEY ist kein Ed25519-Schlüssel.');

const derived = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
const embedded = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
if (!derived.equals(embedded)) fail('UPDATE_SIGNING_KEY passt nicht zum öffentlichen Schlüssel in electron/update-key.js – die Apps würden das Update ablehnen.');

const probe = Buffer.from(`planwerk-schluesselprobe-${Date.now()}`);
if (!crypto.verify(null, probe, publicKeyPem, crypto.sign(null, probe, privateKey))) fail('Probe-Signatur fehlgeschlagen.');
console.log('✔ Signaturschlüssel vorhanden und passend zur App.');
