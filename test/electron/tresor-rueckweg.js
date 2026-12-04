'use strict';
// Rückweg 1.2.0 ↔ diese Version mit dem ECHTEN Electron safeStorage (unter Windows DPAPI über «Local State»).
// Aufruf: electron test/electron/tresor-rueckweg.js  (PLANWERK_TEST_OUT=<ergebnis.json>) – siehe test/tresor-rueckweg.test.js
const { app, safeStorage } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// eigener, leerer userData-Ordner (eigenes «Local State») – nie die echten Daten
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'pw-rueck-userdata-')));

app.whenReady().then(async () => {
  const out = process.env.PLANWERK_TEST_OUT;
  const res = { ok: false, platform: process.platform, electron: process.versions.electron };
  try {
    const { tresorRueckweg } = require('../support/tresor-rueckweg');
    res.protected = safeStorage.isEncryptionAvailable();
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pw-rueck-el-')), 'data');
    const r = await tresorRueckweg({ dir, safeStorage, expectProtected: res.protected });
    res.steps = r.steps;
    res.ok = true;
  } catch (e) {
    res.error = e && e.stack ? e.stack : String(e);
  }
  if (out) fs.writeFileSync(out, JSON.stringify(res, null, 2));
  else console.log(JSON.stringify(res, null, 2));
  app.exit(res.ok ? 0 : 1);
});
