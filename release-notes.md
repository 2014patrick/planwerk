WICHTIG für alle mit Version 1.0.x: Dort klappt das automatische Einspielen von Updates unter Windows nicht – das Update wird geladen, aber nach dem Neustart ist wieder die alte Version da. Bitte die neue Version einmal von Hand installieren: Planwerk beenden, auf https://github.com/2014patrick/planwerk-releases die Datei «Planwerk-1.2.0-portable.exe» herunterladen, die bisherige Planwerk-.exe damit ersetzen und starten. Deine Daten bleiben erhalten.
Wer Version 1.1.0 hat, bekommt dieses Update automatisch.

Planwerk 1.2.0

Updates
- Updates werden ohne PowerShell eingespielt: Die installierte Version startet den geprüften Installer direkt, die portable .exe tauscht Planwerk mit einem eigenen kleinen Helfer aus. Klappt etwas nicht, bleibt die bisherige Version erhalten.
- Nach einem Update meldet Planwerk einmal, ob es geklappt hat – und falls nicht, mit dem Grund und dem Weg zur Download-Seite.
- Downloads und Updates kommen neu von github.com/2014patrick/planwerk-releases.
- Beim Herunterfahren von Windows wird kein Update mehr eingespielt – das geschieht dann beim nächsten Start.
- Wird ein Update beim Windows-Start eingespielt, startet Planwerk danach wieder wie beim Windows-Start (auf Wunsch nur im Infobereich).
- Klappt das Einspielen nicht, versucht Planwerk es beim nächsten Beenden erneut – insgesamt höchstens dreimal, ohne neuen Download, mit Hinweis in den Einstellungen.
