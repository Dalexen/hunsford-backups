# A guide to every file

Every source file starts with a header explaining its job, and the code is
commented throughout.

| File | What it does |
| --- | --- |
| `compose.yaml` | Docker Compose for any server: host network, `./data` and `./backups`. |
| `zimaos/compose.yaml` | The same for ZimaOS/CasaOS import; installs Samba and downloads the app code from the GitHub release; the LAN address, size limit and sign-in addresses. |
| `Dockerfile` | `node:22-alpine`, Samba and the app code. |
| `app/server.js` | Starts the three parts; the pages (Macs, Set up a Mac, Storage, Activity), the Terminal scripts and the Mac helper's API on port 8093. |
| `app/lib/config.js` | Settings from environment variables. |
| `app/lib/util.js` | HTML escaping, reading forms, responses, CSRF tokens, the home-network check, Mac keys, rate limiting, random passwords, sizes and times. |
| `app/lib/store.js` | `backups.json`: people's backup logins, the Macs, the size limit and the activity list. |
| `app/lib/samba.js` | The Time Machine disk: Samba's settings, system accounts and logins for each person, starting `smbd`, and who's connected. |
| `app/lib/mdns.js` | The Bonjour announcements that make Macs list the disk. |
| `app/lib/bundles.js` | Reads each Mac's backup bundle on the disk: which Mac, the last backup, how many, and the size. Deletes one when an administrator asks. |
| `app/lib/scripts.js` | The Terminal scripts for Macs: set-up (with the helper and its LaunchAgent) and removal. |
| `app/lib/signin.js` | The shared sign-in helper (Accounts, WebMail or its own admin password). Sign-ins are kept across restarts in `sessions.json` (hashed ids only). |
| `app/lib/views.js` | The HTML of every page. |
| `app/lib/icons.js` | The shared "Classic Live" icon set and app logos. |
| `app/public/classic.css` | The shared "Classic Live" theme. |
| `app/public/style.css` | This app's own styles. |
| `app/public/app.js` | The Copy buttons, and reloading the Macs page while a backup runs. |
| `app/public/icons.js` | The icon set for the browser. |
| `app/public/dialog.js` | The shared "Are you sure?" and notice boxes, drawn inside the page in the classic look (the browser's own `confirm()` pop-ups don't show in some embedded browsers). Forms with `data-confirm` ask through it. |
| `app/public/icon.svg` | The app's icon (dashboard tile and browser tab). |
