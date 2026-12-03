# Planwerk

**Boards, Aufgaben und Notizen – lokal, verschlüsselt, im Team.**
Eine App von [Sphere Interactive](https://sphere-interactive.com).

- **Boards** wie Trello: Listen und Karten mit Drag & Drop, Labels, Checklisten, Kommentaren, Fälligkeiten, Covern
- **Aufgaben** wie Todoist: Eingang, Heute, Demnächst, Prioritäten P1–P4, Wiederholungen, Schnell-Erfassung («Offerte senden morgen 14:00 p1 #Kunden @Wichtig»)
- **Notizen** wie Evernote: Notizbücher, Rich-Text mit Checklisten, Bildern, Code, Tags, Anheften, Papierkorb
- **Team ohne Cloud:** Ein PC ist Host, andere verbinden sich direkt im lokalen Netz (oder per VPN)

## Sicherheit

| Bereich | Umsetzung |
|---|---|
| Daten auf dem PC | AES-256-GCM, Schlüssel durch Windows DPAPI an das Benutzerkonto gebunden, atomare Schreibvorgänge, tägliche Sicherungskopien (14 Tage) |
| Export / Umzug | Passwortgeschützte Sicherung (scrypt N=2¹⁷ + AES-256-GCM) |
| Netzwerk | Nur TLS 1.3, selbst erzeugtes Host-Zertifikat, das der Client fest pinnt (Fingerabdruck im Einladungscode). Ein Angreifer im Netz kann sich nicht als Host ausgeben. |
| Beitritt | Einmaliger Einladungscode (30 Min. gültig, nur als Hash gespeichert) **und** Bestätigung am Host |
| Anmeldung | Pro Gerät ein 256-Bit-Geheimnis (Host speichert nur den Hash, Vergleich in konstanter Zeit) |
| Missbrauchsschutz | IP-Sperre nach 5 Fehlversuchen, Ratenlimit, Grössenlimit, Zeitlimit für die Anmeldung, keine Kompression |
| Rechte | Rollen Host / Mitglied / Leser. Geräte sehen nur freigegebene Projekte und Notizbücher. Jede Änderung wird serverseitig validiert. |
| App | Sandbox, Context Isolation, strikte CSP, kein Netzwerkzugriff der Oberfläche, keine Navigation, Electron-Fuses (kein RunAsNode, ASAR-Integrität) |
| Updates | GitHub Releases, Ed25519-signiertes Manifest + SHA-512 der .exe, kein Downgrade möglich |

Tests: `npm test` (Model, Netzwerk inkl. Angriffsszenarien, Updater).

## Entwicklung

```bash
npm install
npm start          # UI bauen und Electron starten
npm test           # Tests
npm run dist       # portable .exe in release/
```

## Neue Version veröffentlichen

1. Version in `package.json` erhöhen (z. B. `1.0.2`) und `release-notes.md` anpassen
2. Auf `main` pushen
3. Ein kurzer Linux-Job prüft, ob es die Version schon gibt. Wenn nicht, baut ein Windows-Job die .exe, führt alle Tests aus, signiert `latest.json` und erstellt das Release `v1.0.2` (Tag wird automatisch gesetzt).
4. Alle installierten Planwerk-Apps finden das Update innerhalb von 6 Stunden, prüfen die Signatur und installieren es beim nächsten Beenden.

**GitHub Actions sparsam:** Bei jedem Push laufen nur die schnellen Linux-Tests (`ci.yml`, ca. 1 Minute; Änderungen an `.md`/`docs` lösen nichts aus).
Windows läuft nur bei einer neuen Version oder von Hand (*Actions → Release → Run workflow*, ohne Häkchen «Veröffentlichen» = nur Test und Build).
Es werden keine Artefakte hochgeladen – die .exe geht direkt ins Release.

**Einmalig nötig:** Repository-Secret `UPDATE_SIGNING_KEY` mit dem Inhalt der privaten Schlüsseldatei
(`planwerk-update-signing-key.pem`) anlegen: *Settings → Secrets and variables → Actions → New repository secret*.
Der zugehörige öffentliche Schlüssel steckt in `electron/update-key.js`.
Der private Schlüssel darf **nie** ins Repository.

## Windows SmartScreen

Die .exe ist nicht mit einem kommerziellen Zertifikat signiert. Bei einem Browser-Download fragt SmartScreen
deshalb **einmal** nach («Weitere Informationen → Trotzdem ausführen»). Planwerk entfernt danach die
Download-Markierung von sich selbst, und automatische Updates lösen nie eine Warnung aus.
Dauerhafte Lösung später: Microsoft Artifact Signing (für Firmen in der Schweiz verfügbar), z. B. über die Elegron GmbH.

## Daten

- Standard: `%APPDATA%\Planwerk\data`
- Portabel: Ordner `Planwerk-Daten` neben die .exe legen → verschlüsselte Daten liegen dort, pro PC/Windows-Konto in einem eigenen Unterordner (sync-sicher für Synology Drive/OneDrive). Vorhandene Daten werden beim ersten Start übernommen.
- Firewall: Beim ersten Aktivieren des Host-Modus fragt Windows nach – «Private Netzwerke» erlauben. Standard-Port 47800.
