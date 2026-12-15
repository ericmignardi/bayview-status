# Bayview Status — entire project

This project’s pages, files, and uploads as this browser tab had them at export.
Anything left out is listed below.

## Contents

### Public status page

- `Main.dc.html` — Status page · desktop · light · partial outage
- `Status-Desktop-Dark.dc.html` — Status page · desktop · dark · all operational
- `Status-Phone-Light.dc.html` — Status page · 390 px · light · partial
- `Status-Phone-Dark.dc.html` — Status page · 390 px · dark · major outage
- `Status-First-Run.dc.html` — Status page · first run, no data yet
- `Status-Unavailable.dc.html` — Status page · API unreachable
- `Incident-Public-Active.dc.html` — Public incident · active
- `Incident-Public-Resolved.dc.html` — Public incident · resolved · dark

### Staff · core screens

- `Admin-Dashboard.dc.html` — Dashboard · one service down
- `Admin-Dashboard-Dark.dc.html` — Dashboard · dark
- `Admin-Dashboard-States.dc.html` — Dashboard · states
- `Admin-Monitor-Detail.dc.html` — Monitor detail · healthy, cert expiring
- `Admin-Monitor-States.dc.html` — Monitor detail · down / paused / no data
- `Admin-Monitor-Form.dc.html` — Monitor form · edit LDAP, test passed, validation
- `Admin-Monitor-Form-States.dc.html` — Monitor form · type fields & test states
- `Admin-Incident-Detail.dc.html` — Incident detail · active
- `Admin-Incident-Resolved.dc.html` — Incident detail · resolved, read-only · dark

### Staff · remaining screens

- `Admin-Sign-In.dc.html` — Sign in · demo / error / rate-limited
- `Admin-Incidents.dc.html` — Incidents list · Open tab
- `Admin-New-Incident.dc.html` — New manual incident · drawer
- `Admin-Resolve-Dialog.dc.html` — Resolve incident dialog
- `Admin-Delete-Monitor.dc.html` — Delete monitor dialog
- `Admin-Services.dc.html` — Services & groups · edit drawer, blocked delete
- `Admin-Notifications.dc.html` — Notifications · Discord
- `Admin-Users.dc.html` — Users · add-user drawer
- `Admin-Users-403.dc.html` — Users · technician sees 403
- `Admin-Audit-Log.dc.html` — Audit log · row expanded
- `Admin-Demo-Controls.dc.html` — Demo controls

### Components

- `Components.dc.html` — Components & tokens

### Other files

- `canvas.json` — the canvas: its pages, where each artboard sits, its notes and shapes
- `_runtime/` — what runs the pages in a browser; not part of the design

## Viewing

To view a page, start a local web server in this folder (for example `python3 -I -m http.server`), then open an artboard’s `.dc.html` file through it. Opening the file directly may not work, because some browsers block its scripts.

## Left out of this export

The export never includes hidden files (files whose names start with a dot) or
files the editor keeps for its own use.
