'use strict';
// ============================================================================
// server.js — Backups (codename Hunsford): a Time Machine disk for the Macs
// at home, and pages to set Macs up and follow their backups.
//
// Three parts, all started here:
//  • the Time Machine disk: Samba on port 445 (lib/samba.js);
//  • the Bonjour announcements that make Macs list it (lib/mdns.js);
//  • the web server on port 8093: the pages, the Terminal scripts for Macs
//    (/mac/setup.sh, /mac/remove.sh), and the API the Macs' helper uses:
//      POST /api/mac/register  set-up: check the person's sign-in, list the Mac,
//                              hand back their backup login and a key for the helper
//      POST /api/mac/report    every two minutes: "tmutil status" and the Mac's disks;
//                              the answer carries any "back up now" / "stop" request
//      POST /api/mac/result    how such a request went
//    Answers to the scripts are plain "NAME=value" lines, easy to read in bash.
// It needs the host's network (network_mode: host) for port 445 and Bonjour.
// No frameworks: just Node's built-in http module.
// ============================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./lib/config');
const U = require('./lib/util');
const store = require('./lib/store');
const samba = require('./lib/samba');
const mdns = require('./lib/mdns');
const bundles = require('./lib/bundles');
const scripts = require('./lib/scripts');
const V = require('./lib/views');
const signin = require('./lib/signin');

const PUBLIC = path.join(__dirname, 'public');
const STATIC = {
  '/classic.css': ['classic.css', 'text/css; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icons.js': ['icons.js', 'text/javascript; charset=utf-8'],
  '/dialog.js': ['dialog.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
const SMB_HOST = `${config.HOST_NAME}.local`;

// ---------------------------------------------------------------------------
// Signing in: home accounts (Accounts or WebMail), or Backups' own admin
// password. Everyone who signs in gets a backup login (lib/samba.js).
// ---------------------------------------------------------------------------
const auth = signin.create({
  updates: { repo: 'Dalexen/hunsford-backups' },
  appName: config.APP_NAME,
  appId: 'backups',
  cookie: 'hb_session',
  dataDir: config.DATA_DIR,
  webmailUrl: config.WEBMAIL_URL,
  accountsUrl: config.ACCOUNTS_URL,
  page: V.signinPage,
  // The first-use screens when Backups runs on its own (see lib/signin.js).
  welcome: {
    about: 'A Time Machine disk on your home server: each Mac backs up over Wi-Fi, and you can see and start backups from here.',
    next: [
      { href: '/setup', label: 'Set up a Mac', text: 'one Terminal command, or by hand in Time Machine settings' },
      { href: '/storage', label: 'Storage', text: 'how much space each person\'s backups may use' },
    ],
  },
  onSignIn: async (user) => { await samba.ensurePerson(user.username, user.displayName); },
});

const flashes = new WeakMap();
const takeFlash = (s) => { const f = flashes.get(s) || {}; flashes.delete(s); return f; };
const setFlash = (s, msg, kind = 'ok') => flashes.set(s, { msg, kind });

// A plain-text answer for the scripts.
function lines(res, obj, status = 200) {
  const body = Object.entries(obj).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]+/g, ' ')}`).join('\n') + '\n';
  U.send(res, status, body, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
}

// ---------------------------------------------------------------------------
// What a Mac's helper sends: parse "tmutil status" and "tmutil destinationinfo".
// ---------------------------------------------------------------------------
function parseStatus(text) {
  const t = String(text || '');
  const num = (re) => { const m = re.exec(t); return m ? Number(m[1]) : null; };
  const str = (re) => { const m = re.exec(t); return m ? m[1] : ''; };
  return {
    running: num(/\bRunning = "?(\d)/) === 1,
    phase: str(/\bBackupPhase = "?([A-Za-z]+)/),
    percent: num(/\bPercent = "?(-?[\d.]+(?:e-?\d+)?)/),
    bytes: num(/\bbytes = "?(\d+)/),
    totalBytes: num(/\btotalBytes = "?(\d+)/),
    timeRemaining: num(/\bTimeRemaining = "?(\d+)/),
    at: new Date().toISOString(),
  };
}
function parseDestinations(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    const m = /^(\w[\w ]*?)\s*:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    if (m[1] === 'Name') { cur = { name: m[2].slice(0, 80), url: '' }; out.push(cur); }
    else if (m[1] === 'URL' && cur) cur.url = m[2].replace(/\/\/[^@/]*@/, '//').slice(0, 200);   // never keep a password
  }
  const ip = mdns.state.ip;
  return out.slice(0, 10).map((d) => ({ ...d, ours: d.url.includes(`//${SMB_HOST}/`) || (ip && d.url.includes(`//${ip}/`)) || (d.url === '' && d.name === config.APP_NAME) }));
}

// The Mac making a helper request, or null.
function callerMac(req) {
  const b = U.bearer(req);
  if (!b) return { unknown: false, mac: null };
  const m = store.load().macs[b.id];
  if (!m) return { unknown: true, mac: null };
  if (!U.safeEqual(U.sha256(b.key), m.keyHash)) return { unknown: false, mac: null };
  return { unknown: false, mac: m };
}

async function macApi(req, res, p) {
  const ip = U.clientIp(req);
  if (!U.isPrivate(ip)) return lines(res, { ERROR: 'Only Macs on your own network can use this.' }, 403);

  if (p === '/api/mac/register' && req.method === 'POST') {
    const f = await U.readForm(req);
    const username = String(f.username || '').trim().toLowerCase();
    const key = `${ip}|${username}`;
    if (U.rateLimited(key) || U.rateLimited(ip, 20)) return lines(res, { ERROR: 'Too many tries. Wait five minutes and try again.' });
    const r = await auth.check(username, f.password);
    if (!r.ok) { U.noteFailure(key); U.noteFailure(ip); return lines(res, { ERROR: r.error || "That user name or password isn't right." }); }
    let person;
    try { person = await samba.ensurePerson(r.user.username, r.user.displayName); } catch (e) { return lines(res, { ERROR: e.message }); }
    const owner = person.username;
    const name = String(f.name || 'Mac').trim().slice(0, 63) || 'Mac';
    const hwUuid = /^[0-9A-Fa-f-]{36}$/.test(String(f.hwuuid || '')) ? String(f.hwuuid).toUpperCase() : '';
    const macKey = crypto.randomBytes(32).toString('base64url');
    const existing = Object.values(store.load().macs).find((m) => m.owner === owner && hwUuid && m.hwUuid === hwUuid);
    const id = existing ? existing.id : crypto.randomBytes(6).toString('hex');
    store.update((s) => {
      s.macs[id] = {
        ...(existing || { id, owner, registeredAt: new Date().toISOString(), commands: [], destinations: [], status: null, lastReport: null }),
        name, hwUuid,
        model: String(f.model || '').slice(0, 40),
        os: String(f.os || '').slice(0, 20),
        keyHash: U.sha256(macKey),
      };
    });
    store.event(`${existing ? 'Set up again' : 'Set up'}: ${name} (${person.displayName})`);
    return lines(res, { OK: 1, MAC_ID: id, KEY: macKey, SMBUSER: owner, SMBPASS: person.smbPassword });
  }

  const { unknown, mac } = callerMac(req);
  if (p === '/api/mac/report' && req.method === 'POST') {
    if (unknown) return U.send(res, 200, 'FORGET\n', { 'Content-Type': 'text/plain' });   // removed from the list: the helper removes itself
    if (!mac) return lines(res, { ERROR: 'Not allowed.' }, 401);
    const f = await U.readForm(req);
    const now = Date.now();
    const out = [];
    store.update(() => {
      mac.status = parseStatus(f.status);
      mac.destinations = parseDestinations(f.dest);
      mac.lastReport = new Date(now).toISOString();
      mac.ip = ip;
      for (const c of mac.commands) {
        if ((c.state === 'waiting' || c.state === 'sent') && now - Date.parse(c.at) > 15 * 60e3) { c.state = 'failed'; c.output = 'The Mac didn\u2019t pick this up in time.'; c.doneAt = new Date(now).toISOString(); }
        if (c.state === 'waiting') { c.state = 'sent'; out.push(`COMMAND ${c.id} ${c.action}`); }
      }
    });
    return U.send(res, 200, out.join('\n') + '\n', { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  }
  if (p === '/api/mac/result' && req.method === 'POST') {
    if (!mac) return lines(res, { ERROR: 'Not allowed.' }, 401);
    const f = await U.readForm(req);
    const c = mac.commands.find((x) => x.id === f.id);
    if (c) {
      store.update(() => {
        c.state = f.code === '0' ? 'done' : 'failed';
        c.code = Number(f.code);
        c.output = String(f.output || '').trim().slice(0, 500);
        c.doneAt = new Date().toISOString();
      });
      if (c.state === 'failed') store.event(`${mac.name}: "${c.action === 'backup' ? 'Back up now' : 'Stop'}" failed: ${c.output.slice(0, 120)}`);
    }
    return lines(res, { OK: 1 });
  }
  return lines(res, { ERROR: 'Not found.' }, 404);
}

// ---------------------------------------------------------------------------
// The pages.
// ---------------------------------------------------------------------------

// The Macs this person may see, each with its backup on the disk, plus
// backups on the disk that no listed Mac matches (Macs set up by hand).
async function macItems(s) {
  const st = store.load();
  const visible = (owner) => s.admin || owner === s.username;
  const all = bundles.list();
  const used = new Set();
  const conns = await samba.connections();
  const nameOf = (u) => (st.people[u] && st.people[u].displayName) || u;
  const items = [];
  for (const m of Object.values(st.macs).filter((x) => visible(x.owner)).sort((a, b) => a.name.localeCompare(b.name))) {
    const b = all.find((x) => x.owner === m.owner && !used.has(x.path) && ((m.hwUuid && x.hwUuid === m.hwUuid) || x.name === m.name));
    if (b) used.add(b.path);
    items.push({ m, b, ownerName: nameOf(m.owner), connected: m.ip && conns.some((c) => c.ip === m.ip) });
  }
  for (const b of all.filter((x) => !used.has(x.path) && visible(x.owner))) items.push({ m: null, b, ownerName: nameOf(b.owner), connected: false });
  return items;
}

async function pages(req, res, url, s, csrf) {
  const p = url.pathname;
  const admin = Boolean(s.admin);
  const form = req.method === 'POST' ? await U.readForm(req) : {};
  if (req.method === 'POST' && !U.csrfOk(req, form.csrf)) { setFlash(s, 'This page expired. Try again.', 'error'); return U.redirect(res, '/'); }

  if (p === '/' && req.method === 'GET') {
    const f = takeFlash(s);
    return U.html(res, V.macsPage({ csrf, admin, items: await macItems(s), flashMsg: f.msg, flashKind: f.kind, disk: bundles.disk(), smbError: samba.state.error, mdnsError: mdns.state.error }));
  }

  const mm = p.match(/^\/macs\/([a-f0-9]{12})\/(backup|stop|remove)$/);
  if (mm && req.method === 'POST') {
    const mac = store.load().macs[mm[1]];
    if (!mac || (!admin && mac.owner !== s.username)) { setFlash(s, 'That Mac isn\u2019t on your list.', 'error'); return U.redirect(res, '/'); }
    if (mm[2] === 'remove') {
      store.update((st) => { delete st.macs[mac.id]; });
      store.event(`Removed ${mac.name} from the list (${s.displayName || s.username})`);
      setFlash(s, `${mac.name} was removed from the list. Its backups stay on the server.`);
    } else {
      store.update(() => {
        mac.commands = [{ id: crypto.randomBytes(4).toString('hex'), action: mm[2], at: new Date().toISOString(), state: 'waiting' }, ...(mac.commands || [])].slice(0, 10);
      });
      store.event(`${s.displayName || s.username} asked ${mac.name} to ${mm[2] === 'backup' ? 'back up now' : 'stop backing up'}`);
      setFlash(s, mm[2] === 'backup' ? `${mac.name} starts a backup within two minutes (if it's on and awake).` : `${mac.name} stops within two minutes.`);
    }
    return U.redirect(res, '/');
  }

  if (p === '/bundles/remove' && req.method === 'POST') {
    if (!admin) return U.redirect(res, '/');
    try {
      bundles.remove(String(form.owner || ''), String(form.file || ''));
      store.event(`Deleted the backups ${form.owner}/${form.file} (${s.displayName || s.username})`);
      setFlash(s, 'Those backups were deleted.');
    } catch (e) { setFlash(s, `They couldn't be deleted: ${e.message}`, 'error'); }
    return U.redirect(res, '/');
  }

  if (p === '/setup' && req.method === 'GET') {
    let person = store.load().people[s.username];
    let f = takeFlash(s);
    if (!person) {
      try { person = await samba.ensurePerson(s.username, s.displayName); } catch (e) { f = { msg: e.message, kind: 'error' }; }
    }
    const base = `http://${SMB_HOST}:${config.WEB_PORT}`;
    return U.html(res, V.setupPage({
      csrf, admin, person, flashMsg: f.msg, flashKind: f.kind, smbHost: SMB_HOST,
      command: `curl -fsSL ${base}/mac/setup.sh | bash`,
      removeCommand: `curl -fsSL ${base}/mac/remove.sh | bash`,
    }));
  }
  if (p === '/setup/new-password' && req.method === 'POST') {
    try { await samba.newPassword(s.username); setFlash(s, 'Your new backup password is ready. Give it to Time Machine on each of your Macs when it asks.'); } catch (e) { setFlash(s, e.message, 'error'); }
    return U.redirect(res, '/setup');
  }

  if (!admin) return U.html(res, V.errorPage({ csrf, admin, title: 'Not allowed', message: 'Only administrators can open this page.' }), 403);

  if (p === '/storage' && req.method === 'GET') {
    const st = store.load();
    const all = bundles.list();
    const people = Object.values(st.people).map((x) => ({
      ...x,
      macs: all.filter((b) => b.owner === x.username).length,
      bytes: all.filter((b) => b.owner === x.username).reduce((n, b) => n + (b.sizeBytes || 0), 0),
    })).sort((a, b) => b.bytes - a.bytes);
    const f = takeFlash(s);
    return U.html(res, V.storagePage({ csrf, disk: bundles.disk(), people, maxSize: st.settings.maxSize, smb: samba.state, mdns: mdns.state, connections: await samba.connections(), flashMsg: f.msg, flashKind: f.kind, lanIp: mdns.state.ip }));
  }
  if (p === '/storage/size' && req.method === 'POST') {
    const n = Number(form.size);
    const unit = form.unit === 'T' ? 'T' : 'G';
    if (!Number.isInteger(n) || n < 1 || n > 99999) { setFlash(s, 'Enter a whole number.', 'error'); return U.redirect(res, '/storage'); }
    store.update((st) => { st.settings.maxSize = `${n}${unit}`; });
    samba.reload();
    store.event(`Set the backup size limit to ${n} ${unit}B per person`);
    setFlash(s, `Saved. Time Machine sees the new size at its next backup.`);
    return U.redirect(res, '/storage');
  }
  if (p === '/activity' && req.method === 'GET') return U.html(res, V.activityPage({ csrf, log: store.load().log.slice(0, 200) }));

  return U.html(res, V.errorPage({ csrf, admin, title: 'Not found', message: 'There is no page here.' }), 404);
}

// ---------------------------------------------------------------------------
// The web server.
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (!config.ALLOW_PUBLIC && !U.isPrivate(U.clientIp(req))) return U.send(res, 403, 'Backups only answers on your own network.', { 'Content-Type': 'text/plain' });
    if (p === '/health') return U.json(res, { ok: true, smb: samba.state.running });
    if (STATIC[p]) {
      const [file, type] = STATIC[p];
      return U.send(res, 200, fs.readFileSync(path.join(PUBLIC, file)), { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' });
    }
    if (p === '/mac/setup.sh' || p === '/mac/remove.sh') {
      return U.send(res, 200, p === '/mac/setup.sh' ? scripts.setup() : scripts.remove(), { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (p.startsWith('/api/mac/')) return await macApi(req, res, p);
    if (await auth.handle(req, res, url)) return;
    const s = auth.guard(req, res, url);
    if (!s) return;
    const csrf = U.csrfToken(req, res);
    res.signinHeader = auth.headerHtml(s, auth.csrf(req, res));
    return await pages(req, res, url, s, csrf);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) U.json(res, { error: e.status === 413 ? 'Too much data.' : 'Something went wrong.' }, e.status || 500);
  }
});

// With Accounts: people who may no longer use Backups can't back up either.
async function followAccounts() {
  const people = auth.people();
  if (!people) return;
  const allowed = new Set(people.map((u) => u.username));
  for (const p of Object.values(store.load().people)) await samba.setDisabled(p.username, !allowed.has(p.username));
}

store.load();
samba.start().then(() => console.log(`Time Machine disk ${samba.state.error ? 'not running: ' + samba.state.error : 'started'}`));
mdns.start();
server.listen(config.WEB_PORT, () => console.log(`Backups on port ${config.WEB_PORT}`));
bundles.scan().catch(() => {});
setInterval(() => {
  bundles.scan().catch((e) => console.error('reading backups:', e.message));
  followAccounts().catch((e) => console.error('following Accounts:', e.message));
}, 10 * 60e3).unref();
setTimeout(() => followAccounts().catch(() => {}), 30e3).unref();

// Stop cleanly: say goodbye on the network and stop the file server.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    mdns.goodbye();
    samba.stop();
    setTimeout(() => process.exit(0), 500);
  });
}
