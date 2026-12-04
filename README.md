# Planwerk

**Boards, Aufgaben und Notizen – lokal, verschlüsselt, im Team.**
Eine App von [Sphere Interactive](https://sphere-interactive.com).

- **Boards** wie Trello: Listen und Karten mit Drag & Drop, Labels, Checklisten, Kommentaren, Fälligkeiten, Titelbildern, Anhängen (PDFs, Pläne, Fotos)
- **Aufgaben** wie Todoist: Eingang, Heute, Demnächst, Prioritäten P1–P4, Wiederholungen, Schnell-Erfassung («Offerte senden morgen 14:00 p1 #Kunden @Wichtig», «Baustellensitzung jeden Montag 7:30»)
- **Notizen** wie Evernote: Notizbücher, Rich-Text mit Checklisten, Bildern, Code, Tags, Anheften – im Team gleichzeitig bearbeitbar
- **Team ohne Cloud:** Ein PC ist Host, andere verbinden sich direkt im lokalen Netz (oder per VPN). Ist der Host aus, bleibt alles lesbar.
- **Vorlagen** für Elektro-Projekte (Installation, Abnahme, Service; Checklisten Mess- und Prüfprotokoll, SiNa, Abnahme, Baustart) und eigene Vorlagen
- **Papierkorb** mit «Rückgängig», **Archiv** für abgeschlossene Projekte, **E-Mail (.eml) → Aufgabe** per Drag & Drop
- **Verknüpfungen** (optional): Fälligkeiten in Zenit, Zeit buchen in Orbit, Aufgaben aus Mail

## Sicherheit

| Bereich | Umsetzung |
|---|---|
| Daten auf dem PC | AES-256-GCM, jede Datei mit eigenem Namen als AAD (nicht vertauschbar). Schlüssel durch Windows DPAPI an das Benutzerkonto gebunden. Projekte, Notizen und Anhänge in getrennten Dateien, Schreibvorgänge über ein Journal atomar, tägliche Sicherungen (14 Tage), beschädigte Dateien werden erkannt und aus der Sicherung ersetzt |
| Wiederherstellung | Wiederherstellungsschlüssel (160 Bit, zum Ausdrucken): zweiter, mit scrypt gesicherter Zugang zum Datenschlüssel – für ein neu aufgesetztes Windows oder einen anderen PC |
| Export / Umzug | Passwortgeschützte Sicherung (scrypt N=2¹⁷ + AES-256-GCM), inkl. Anhänge |
| Netzwerk | Nur TLS 1.3, selbst erzeugtes Host-Zertifikat, das der Client fest pinnt (Fingerabdruck im Einladungscode). Ein Angreifer im Netz kann sich nicht als Host ausgeben. |
| Beitritt | Einmaliger Einladungscode (30 Min. gültig, nur als Hash gespeichert) **und** Bestätigung am Host |
| Anmeldung | Pro Gerät ein 256-Bit-Geheimnis (Host speichert nur den Hash, Vergleich in konstanter Zeit) |
| Missbrauchsschutz | IP-Sperre nach 5 Fehlversuchen, Ratenlimit, Grössenlimits, Zeitlimit für die Anmeldung, keine Kompression |
| Rechte | Rollen Host / Mitglied / Leser. Geräte sehen nur freigegebene Projekte und Notizbücher – auch Anhänge und Bilder nur aus Freigegebenem. Jede Änderung wird serverseitig validiert, Notiz-Änderungen (Yjs) nach einer festen Liste erlaubter Elemente geprüft. |
| Offline-Kopie | Auf verbundenen Geräten verschlüsselt (Geräteschlüssel, DPAPI), wird beim Entfernen des Geräts gelöscht |
| Anhänge | Werden verschlüsselt gespeichert. Beim Öffnen: Dateien von anderen erhalten die «Aus dem Internet»-Markierung (Windows warnt wie bei einem Download), ausführbare Dateitypen öffnet Planwerk nie direkt |
| App | Sandbox, Context Isolation, strikte CSP, kein Netzwerkzugriff der Oberfläche, keine Navigation, Electron-Fuses (kein RunAsNode, ASAR-Integrität) |
| Updates | GitHub Releases im öffentlichen Repo [planwerk-releases](https://github.com/2014patrick/planwerk-releases), Ed25519-signiertes Manifest + SHA-512 der .exe und des Installers, kein Downgrade. Eingespielt wird ohne PowerShell und ohne Skripte (gemeinsamer Update-Kern in `vendor/sphere-core/`): installiert startet der geprüfte Installer direkt, portabel tauscht ein eigener Helfer die .exe; bei einem Fehler bleibt die bisherige Version. Signiert wird in einem eigenen Job ohne npm-Pakete; der Windows-Build sieht den Schlüssel nie. |
| Verknüpfungen | Verschlüsselte Dateien (AES-256-GCM) in einem lokalen Ordner, Schlüssel nur per Verknüpfungscode. Links `planwerk://` öffnen nur die Schnell-Erfassung – nichts passiert ohne Bestätigung. |

Tests: `npm test` (Modell, Speicher, Echtzeit-Notizen, Netzwerk inkl. Angriffsszenarien, Updater inkl. Einspielen über den Update-Kern, Verknüpfungen, Schnell-Erfassung).
Unter Windows zusätzlich vor jedem Release: `test/windows/ci.js` und das Update aus der gebauten App heraus (`vendor/sphere-core/ci/windows-update-test.ps1`, siehe unten).

## Entwicklung

```bash
npm install
npm start          # UI bauen und Electron starten
npm test           # Tests
npm run dist       # portable .exe und Installer in release/ (Installer nur unter Windows)
```

## Portabel oder installiert

| | Portable .exe | Installer |
|---|---|---|
| Datei | `Planwerk-X.Y.Z-portable.exe` | `Planwerk-Setup-X.Y.Z.exe` |
| Ort | wo die .exe liegt | `%LOCALAPPDATA%\Programs\planwerk` (ohne Administratorrechte) |
| Startmenü / Desktop | – | ja |
| Updates | ein unsichtbarer Helfer tauscht die .exe nach dem Beenden aus (die alte bleibt versteckt als `.Planwerk.vorherige-version.exe` daneben) | startet den geprüften Installer still; er ersetzt die Programmdateien und behält die Daten |

Beide: Mit Windows starten (Einstellungen → Allgemein), automatische Updates. Nach einem Update meldet Planwerk einmal, ob es geklappt hat; schlägt das Einspielen fehl, versucht es Planwerk höchstens dreimal erneut (ohne neuen Download) und zeigt danach den Weg zur Download-Seite. Die installierte Version übernimmt beim ersten Start den zuletzt benutzten Datenordner (auch den der portablen Version). Deinstallieren lässt die Daten stehen.

Downloads: [github.com/2014patrick/planwerk-releases](https://github.com/2014patrick/planwerk-releases) (ab 1.2.0; bis 1.1.0 lagen sie hier).

## Neue Version veröffentlichen

1. Version in `package.json` und `package-lock.json` erhöhen (z. B. `npm version 1.2.1 --no-git-tag-version`) und `release-notes.md` anpassen
2. Auf `main` pushen – danach läuft alles von selbst (`.github/workflows/release.yml`):
   1. **Version prüfen** (Linux, Sekunden): Gibt es `vX.Y.Z` schon (in `planwerk-releases` oder hier)? Dann Ende. Prüft auch die Secrets `UPDATE_SIGNING_KEY` (passt zur App?) und `RELEASES_TOKEN` (Zugriff auf `planwerk-releases`, Repo öffentlich und nicht leer).
   2. **Windows** (ohne Signaturschlüssel und Token): Tests, portable .exe und Installer bauen und echt prüfen – `test/windows/ci.js` (Internet-Markierung, Selbsttests, Tausch bei gesperrter .exe, stille Installation, Deinstallation) und das **Update aus der gebauten App heraus**, installiert und portabel (`vendor/sphere-core/ci/windows-update-test.ps1`). Die beiden .exe kommen als unsichtbarer Release-Entwurf `build-<Lauf>` zum nächsten Schritt – kein Artefakt.
   3. **Signieren** (Linux, ohne npm-Pakete): holt die .exe, vergleicht die SHA-256 mit dem Windows-Job, signiert `latest.json`, prüft es mit dem Prüfcode von Planwerk 1.0.x, 1.1.0 und der neuen Version (`scripts/verify-release.js`) und veröffentlicht `vX.Y.Z` in **`2014patrick/planwerk-releases`**. Übergang: Solange dieses Repo öffentlich ist, zusätzlich hier – Planwerk 1.0.x und 1.1.0 lesen Updates noch von hier. Danach prüft `scripts/check-published.js` jedes Release so, wie die Apps es sehen.
   4. **Aufräumen**: löscht den Entwurf `build-<Lauf>`, auch nach einem Fehler.
3. Alle installierten Planwerk-Apps finden das Update innerhalb von 6 Stunden, prüfen die Signatur und spielen es beim nächsten Beenden oder Start ein.

Fehlt ein Release danach nur hier (Veröffentlichung abgebrochen), übernimmt der Job **Übergang** die geprüften Dateien aus `planwerk-releases` ohne neuen Build: *Actions → Release → Run workflow* mit Häkchen «Veröffentlichen».

**GitHub Actions sparsam:** Bei jedem Push laufen nur die schnellen Linux-Tests (`ci.yml`, ca. 1 Minute; Änderungen an `.md`/`docs` lösen nichts aus).
Windows läuft nur bei einer neuen Version oder von Hand (*Actions → Release → Run workflow*; ohne Häkchen «Veröffentlichen» – Standard – nur Test und Build).
Keine Artefakte, kein npm-Cache, `npm ci --ignore-scripts`, Actions auf Commit-Hashes gepinnt.
Dependabot (`.github/dependabot.yml`) schlägt Updates wöchentlich gebündelt vor.

**Einmalig nötig** (*Settings → Secrets and variables → Actions → New repository secret*):
- `UPDATE_SIGNING_KEY`: Inhalt der privaten Schlüsseldatei (`planwerk-update-signing-key.pem`). Der zugehörige öffentliche Schlüssel steckt in `electron/update-key.js`. Der private Schlüssel darf **nie** ins Repository.
- `RELEASES_TOKEN`: fine-grained Personal Access Token – *Repository access*: nur `2014patrick/planwerk-releases`, *Permissions*: **Contents: Read and write** (Metadata: Read kommt automatisch dazu).

`planwerk-releases` braucht mindestens einen Commit (z. B. die Download-Seite aus `release-repo/README.md`), sonst lässt sich dort kein Release anlegen.

**Gemeinsamer Update-Kern:** `vendor/sphere-core/` ist eine Kopie des Update-Kerns von Sphere Interactive (mit Prüfsummen in `SPHERE-CORE.json`) – nie von Hand ändern. Die Linux-CI prüft die Kopie mit `node vendor/sphere-core/scripts/sync.mjs --check .`.

## Verknüpfungen mit anderen Apps

Einstellungen → Verknüpfungen. Jede Verknüpfung ist einzeln ein- und ausschaltbar und hat einen eigenen Schlüssel.

**Ordner:** `%LOCALAPPDATA%\Sphere Interactive\Verknuepfungen\` (lokal, nicht synchronisiert)

| Datei | Inhalt |
|---|---|
| `planwerk-zenit.slk` | `{ v: 1, from, to, at, calendar: { name, color }, ics }` – offene Aufgaben mit Fälligkeit als iCalendar (Ganztag oder 30 Min., Wiederholung als RRULE, `URL:planwerk://oeffnen?projekt=…&aufgabe=…`), auf Wunsch nur eigene |
| `planwerk-orbit.slk` | `{ v: 1, from, to, at, projects: [{ id, title, color, inbox }], tasks: [{ id, projectId, title, list, due, priority }] }` |
| `orbit-planwerk.slk` | Antwort von Orbit: `{ v: 1, at, version, bookings: { <aufgaben-id>: <minuten> }, capabilities: [] }` – Planwerk zeigt die gebuchte Zeit an der Aufgabe |
| `zenit-planwerk.slk` | Antwort von Zenit: `{ v: 1, at, version }` (zeigt in Planwerk «verbunden») |

**Format:** `"SLNK"` · `0x01` · IV (12 Byte) · Tag (16 Byte) · AES-256-GCM(JSON, UTF-8),
AAD = `sphere-link:v1:<von>:<an>` (z. B. `sphere-link:v1:planwerk:zenit`). Planwerk schreibt atomar und liest Antworten alle 30 Sekunden.

**Verknüpfungscode:** `SL1-<ZIEL>-XXXX-XXXX-…` = der 256-Bit-Schlüssel in Crockford-Base32 (`0-9 A-Z` ohne `I L O U`), in Vierergruppen. In der anderen App einfügen. «Neuer Code» in Planwerk macht den alten ungültig.

**Links** (z. B. aus Mail; öffnen nur die Schnell-Erfassung bzw. die Aufgabe):
- `planwerk://aufgabe?titel=…&notiz=…&quelle=mail&link=https://…`
- `planwerk://oeffnen?projekt=<id>&aufgabe=<id>`

## Windows SmartScreen

Die .exe ist nicht mit einem kommerziellen Zertifikat signiert. Bei einem Browser-Download fragt SmartScreen
deshalb **einmal** nach («Weitere Informationen → Trotzdem ausführen»). Planwerk entfernt danach die
Download-Markierung von sich selbst, und automatische Updates lösen nie eine Warnung aus.
Dauerhafte Lösung später: Microsoft Artifact Signing (für Firmen in der Schweiz verfügbar), z. B. über die Elegron GmbH.

## Daten

- Standard: `%APPDATA%\Planwerk\data`
- Portabel: Ordner `Planwerk-Daten` neben die .exe legen → verschlüsselte Daten liegen dort, pro PC/Windows-Konto in einem eigenen Unterordner (sync-sicher für Synology Drive/OneDrive). Vorhandene Daten werden beim ersten Start übernommen.
- Wiederherstellungsschlüssel: Einstellungen → Daten & Sicherheit. Ohne ihn sind die Daten nach einem neu aufgesetzten Windows nicht mehr lesbar (DPAPI).
- Firewall: Beim ersten Aktivieren des Host-Modus fragt Windows nach – «Private Netzwerke» erlauben. Standard-Port 47800. Die portable .exe entpackt sich bei jedem Start in einen neuen temporären Ordner; die Freigabe gilt aber pro Pfad. Für den PC, der Host ist, darum die installierte Version verwenden.
