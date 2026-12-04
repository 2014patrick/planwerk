<p align="center"><img src="planwerk.png" width="128" alt="Planwerk"></p>

<h1 align="center">Planwerk</h1>
<p align="center">Boards, Aufgaben und Notizen – lokal, verschlüsselt, im Team.<br>Eine App von <a href="https://sphere-interactive.com">Sphere Interactive</a>.</p>

---

Dieses Repository enthält nur die veröffentlichten Versionen. Planwerk holt sich hier seine Updates (ab Version 1.2.0).

## Herunterladen

Unter **[Releases → neueste Version](../../releases/latest)** (Windows 10/11, 64 Bit):

| Datei | Was |
|---|---|
| `Planwerk-Setup-<Version>.exe` | **Installer – empfohlen**: ohne Administratorrechte, nur für deinen Windows-Benutzer, mit Startmenü- und Desktop-Verknüpfung |
| `Planwerk-<Version>-portable.exe` | Portable Version ohne Installation, z. B. für einen USB-Stick oder einen Sync-Ordner |
| `latest.json` | Signierte Update-Beschreibung – musst du nicht herunterladen, Planwerk liest sie selbst |

> **Wichtig für alle mit Planwerk 1.0.x:** Dort klappt das automatische Einspielen von Updates nicht – das Update wird geladen, aber nach dem Neustart ist wieder die alte Version da. Bitte die neue Version einmal von Hand installieren: Planwerk beenden, die neueste `Planwerk-<Version>-portable.exe` herunterladen, die bisherige Planwerk-.exe damit ersetzen und starten. Deine Daten bleiben erhalten. Ab Version 1.1.0 kommen Updates automatisch.

**Installer:** Doppelklick, fertig. Planwerk wird nach `%LOCALAPPDATA%\Programs\planwerk` installiert. Deinstallieren über Einstellungen → Apps → Planwerk – deine Daten bleiben dabei erhalten. Updates spielt Planwerk selbst ein.

**Portabel:** Die `.exe` irgendwo hinlegen und starten. Liegt daneben ein Ordner `Planwerk-Daten`, speichert Planwerk dort (pro PC und Windows-Konto ein eigener Unterordner – sicher für Synology Drive oder OneDrive), sonst in `%APPDATA%\Planwerk`. Updates tauscht Planwerk selbst aus; die vorherige Version bleibt versteckt als Sicherung daneben.

**Team (Host-Modus):** Für den PC, der Host ist, die installierte Version verwenden. Windows fragt beim ersten Aktivieren nach der Firewall-Freigabe – «Private Netzwerke» erlauben (Port 47800).

**SmartScreen:** Beim ersten Start einer heruntergeladenen Datei kann Windows «Der Computer wurde durch Windows geschützt» anzeigen, weil Planwerk nicht mit einem gekauften Zertifikat signiert ist → «Weitere Informationen» → «Trotzdem ausführen». Danach kommt die Warnung nicht wieder, und automatische Updates laufen ohne Warnung.

## Funktionen

- **Boards** wie Trello: Listen und Karten mit Drag & Drop, Labels, Checklisten, Kommentaren, Fälligkeiten, Anhängen
- **Aufgaben** wie Todoist: Eingang, Heute, Demnächst, Prioritäten, Wiederholungen, Schnell-Erfassung
- **Notizen** wie Evernote: Notizbücher, Rich-Text, Bilder, im Team gleichzeitig bearbeitbar
- **Team ohne Cloud:** Ein PC ist Host, andere verbinden sich direkt im lokalen Netz (oder per VPN)
- Vorlagen für Elektro-Projekte, Papierkorb mit «Rückgängig», Archiv, E-Mail (.eml) → Aufgabe

## Sicherheit

- Alle Daten verschlüsselt (AES-256-GCM), Schlüssel an dein Windows-Konto gebunden, dazu ein Wiederherstellungsschlüssel zum Ausdrucken
- Keine Konten, keine Cloud, keine Telemetrie – die einzige Verbindung nach aussen ist die Update-Prüfung hier auf GitHub (im Team zusätzlich die direkte, verschlüsselte Verbindung zum Host)
- Jede Version enthält `latest.json` (Version, Grösse und SHA-512 der portablen .exe und des Installers) mit Ed25519-Signatur. Planwerk spielt ein Update nur ein, wenn die Signatur zum eingebauten Schlüssel passt, die Version neuer ist und die heruntergeladene Datei genau dem Manifest entspricht.

Öffentlicher Schlüssel (Ed25519):
```
MCowBQYDK2VwAyEApyvlPJgHcznLbSL9d5n7uZK8wAxR6tQGXt7V94uWWiQ=
```

[sphere-interactive.com](https://sphere-interactive.com)

© 2026 Sphere Interactive
