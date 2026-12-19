'use strict';
// ============================================================================
// views.js — the HTML for every page, built as template strings. Anything
// that came from a person or a Mac goes through esc() so it can't inject
// HTML. Styling: public/classic.css (the shared "Classic Live" theme) and
// public/style.css.
// ============================================================================
const { esc, fmtTime, fmtSize, ago } = require('./util');
const icons = require('./icons');
const config = require('./config');

const BRAND = config.APP_NAME;            // "Backups" (Hunsford is only the codename)
const LOGO = icons.logo('backups');       // the crimson orb with a clock

const brandHtml = () => `${LOGO}<span>${esc(BRAND)}</span>`;

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - ${esc(BRAND)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/classic.css">
<link rel="stylesheet" href="/style.css">
</head>
<body>
${body}
<script src="/dialog.js"></script>
<script src="/app.js"></script>
</body>
</html>`;
}
function flash(msg, kind = 'info') {
  if (!msg) return '';
  return `<div class="cl-note ${kind === 'info' ? '' : esc(kind)}" role="status">${esc(msg)}</div>`;
}
const hidden = (csrf) => `<input type="hidden" name="csrf" value="${esc(csrf)}">`;

// Header, navigation pane and content.
function shell(title, active, inner, { csrf, admin }) {
  const item = (href, id, label, icon) => `<a class="cl-item${active === id ? ' active' : ''}" href="${href}">${icons.svg(icon)}<span class="cl-name">${label}</span></a>`;
  return page(title, `
<div class="cl-app" data-csrf="${esc(csrf)}">
  <header class="cl-header">
    <a class="cl-brand" href="/">${brandHtml()}</a>
    <div class="cl-header-links"><!--signin--></div>
  </header>
  <div class="cl-body">
    <nav class="cl-nav">
      <div class="cl-nav-head">Time Machine</div>
      <div class="cl-navlist">
        ${item('/', 'macs', admin ? 'Macs' : 'My Macs', 'laptop')}
        ${item('/setup', 'setup', 'Set up a Mac', 'new')}
        ${admin ? item('/storage', 'storage', 'Storage', 'server') : ''}
        ${admin ? item('/activity', 'activity', 'Activity', 'clock') : ''}
      </div>
    </nav>
    <main class="cl-main">${inner}</main>
  </div>
  <footer class="cl-footer"><span>${esc(BRAND)}</span> &middot; <span>Time Machine backups for your Macs</span></footer>
</div>`);
}

// How healthy a Mac's backups are, from the date of the last one.
function health(last) {
  if (!last) return { kind: 'bad', text: 'No backup yet' };
  const h = (Date.now() - Date.parse(last)) / 3600e3;
  if (h < 26) return { kind: 'ok', text: `Backed up ${ago(last)}` };
  if (h < 24 * 7) return { kind: 'warn', text: `Last backup ${ago(last)}` };
  return { kind: 'bad', text: `Last backup ${ago(last)}` };
}

// The words for Time Machine's phases (from "tmutil status").
const PHASES = {
  Starting: 'Starting', MountingBackupVol: 'Connecting to the backup disk', MountingBackupVolForHealthCheck: 'Connecting to the backup disk',
  PreparingSourceVolumes: 'Preparing', FindingChanges: 'Looking for changes', FindingBackupVol: 'Looking for the backup disk',
  Copying: 'Backing up', ThinningPreBackup: 'Cleaning up old backups', ThinningPostBackup: 'Cleaning up old backups',
  Finishing: 'Finishing', HealthCheckFsck: 'Checking the backups', HealthCheckCopyHFSMeta: 'Checking the backups', LazyThinning: 'Cleaning up',
  DeletingOldBackups: 'Cleaning up old backups', Stopping: 'Stopping',
};

// One Mac (or one backup found on the disk without a helper).
function macCard({ m, b, csrf, admin, ownerName, connected }) {
  const last = b && (b.lastBackup || b.modified);
  const h = health(last);
  const st = m && m.status;
  const fresh = st && Date.now() - Date.parse(st.at) < 10 * 60e3;
  const running = fresh && st.running;
  const pct = running && st.percent >= 0 ? Math.round(st.percent * 100) : null;
  const helperSeen = m && m.lastReport;
  const pending = m && (m.commands || []).find((c) => c.state === 'waiting' || c.state === 'sent');
  const lastCmd = m && (m.commands || []).find((c) => c.state === 'done' || c.state === 'failed');
  const id = m ? m.id : '';
  const title = m ? m.name : b.name;
  const linked = m && (m.destinations || []).some((d) => d.ours);
  return `<div class="cl-box hb-mac">
  <div class="cl-box-title">${icons.svg('laptop')} ${esc(title)}${admin ? ` <span class="cl-small cl-muted">&middot; ${esc(ownerName)}</span>` : ''}</div>
  <div class="cl-box-body hb-mac-body">
    <div class="hb-state ${running ? 'run' : h.kind}">
      ${running ? `<b>${esc(PHASES[st.phase] || st.phase || 'Backing up')}${pct !== null ? ` &middot; ${pct}%` : ''}</b>
        ${pct !== null ? `<div class="hb-bar"><span style="width:${pct}%"></span></div>` : ''}
        ${st.totalBytes ? `<div class="cl-small">${fmtSize(st.bytes || 0)} of ${fmtSize(st.totalBytes)}${st.timeRemaining ? ` &middot; about ${Math.max(1, Math.round(st.timeRemaining / 60))} minutes left` : ''}</div>` : ''}`
      : `<b>${esc(h.text)}</b>${last ? `<div class="cl-small cl-muted">${esc(fmtTime(last))}</div>` : ''}`}
    </div>
    <table class="hb-facts"><tbody>
      ${m ? `<tr><th>Mac</th><td>${esc(m.model || 'Mac')}${m.os ? ` &middot; macOS ${esc(m.os)}` : ''}</td></tr>` : ''}
      <tr><th>On the server</th><td>${b ? `${b.sizeBytes != null ? esc(fmtSize(b.sizeBytes)) : 'Size being measured'}${b.backups ? ` &middot; ${b.backups} backup${b.backups === 1 ? '' : 's'} kept` : ''}` : 'Nothing yet'}</td></tr>
      ${m ? `<tr><th>Helper</th><td>${helperSeen ? `Last heard from ${esc(ago(m.lastReport))}${linked ? '' : ' &middot; <span class="hb-warn">Time Machine on this Mac doesn\u2019t use ' + esc(BRAND) + ' yet</span>'}` : 'Not heard from yet'}</td></tr>` : `<tr><th>Helper</th><td><span class="cl-muted">Not installed (set up by hand). Run the command on <a href="/setup">Set up a Mac</a> to follow backups here and start them from here.</span></td></tr>`}
      ${connected ? '<tr><th>Connected</th><td>Yes, right now</td></tr>' : ''}
      ${lastCmd ? `<tr><th>Last request</th><td class="cl-small">${lastCmd.action === 'backup' ? 'Back up now' : 'Stop'}: ${lastCmd.state === 'done' ? 'done' : 'failed'} ${esc(ago(lastCmd.doneAt))}${lastCmd.state === 'failed' && lastCmd.output ? ` <span class="cl-muted">(${esc(lastCmd.output.slice(0, 160))})</span>` : ''}</td></tr>` : ''}
    </tbody></table>
    <div class="hb-actions">
      ${m ? (pending ? `<span class="cl-small cl-muted">${pending.action === 'backup' ? 'Back up now' : 'Stop'}: waiting for the Mac (it checks in every two minutes while it's on and awake)</span>`
      : running ? `<form method="post" action="/macs/${esc(id)}/stop">${hidden(csrf)}<button class="cl-btn" type="submit">Stop backup</button></form>`
        : `<form method="post" action="/macs/${esc(id)}/backup">${hidden(csrf)}<button class="cl-btn cl-btn-primary" type="submit">${icons.svg('refresh')} Back up now</button></form>`) : ''}
      ${m ? `<form method="post" action="/macs/${esc(id)}/remove" data-confirm="Remove ${esc(m.name)} from this list? Its helper removes itself; its backups stay on the server and Time Machine keeps backing up.">${hidden(csrf)}<button class="cl-btn" type="submit" data-confirm-ok="Remove">Remove from list</button></form>` : ''}
      ${admin && b ? `<form method="post" action="/bundles/remove" data-confirm="Delete every backup of ${esc(b.name)} (${esc(b.sizeBytes != null ? fmtSize(b.sizeBytes) : 'all of it')})? This can't be undone. Time Machine starts again from a full backup next time.">${hidden(csrf)}<input type="hidden" name="owner" value="${esc(b.owner)}"><input type="hidden" name="file" value="${esc(b.file)}"><button class="cl-btn cl-btn-danger" type="submit" data-confirm-ok="Delete backups">Delete backups</button></form>` : ''}
    </div>
  </div>
</div>`;
}

// Macs: every Mac (administrator) or the person's own.
function macsPage({ csrf, admin, items, flashMsg, flashKind, disk, smbError, mdnsError }) {
  const cards = items.map((it) => macCard({ ...it, csrf, admin })).join('');
  return shell(admin ? 'Macs' : 'My Macs', 'macs', `
${flash(flashMsg, flashKind)}
${admin && smbError ? flash(smbError, 'error') : ''}
${admin && mdnsError ? flash(mdnsError, 'error') : ''}
${admin && disk.total ? `<p class="cl-small cl-muted hb-disk">${icons.svg('server')} Backup disk: ${esc(fmtSize(disk.free))} free of ${esc(fmtSize(disk.total))}</p>` : ''}
${cards || `<div class="cl-box"><div class="cl-box-title">No Macs yet</div><div class="cl-box-body">
  <p>${admin ? 'No Mac backs up here yet.' : 'None of your Macs backs up here yet.'} Open <a href="/setup">Set up a Mac</a> to start: it takes a minute.</p></div></div>`}`, { csrf, admin });
}

// Set up a Mac: the Terminal command, or by hand, and the person's backup login.
function setupPage({ csrf, admin, person, command, removeCommand, flashMsg, flashKind, smbHost }) {
  return shell('Set up a Mac', 'setup', `
${flash(flashMsg, flashKind)}
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('laptop')} The quick way: one command</div>
  <div class="cl-box-body">
    <ol class="cl-steps">
      <li>On the Mac, open <b>Terminal</b> (Applications &rsaquo; Utilities, or search for it with Spotlight).</li>
      <li>Paste this and press Return:
        <div class="hb-copy"><input class="cl-input hb-cmd" value="${esc(command)}" readonly aria-label="Set-up command"><button class="cl-btn" type="button" data-copy=".hb-cmd">Copy</button></div></li>
      <li>Type your user name and password (the same as WebMail), then press Return to add the backup disk. macOS asks for the Mac's own password.</li>
    </ol>
    <p class="cl-small cl-muted">The command lists the Mac here, installs a small helper that reports how backups are going every two minutes (and starts a backup when you press <b>Back up now</b>), and adds ${esc(config.APP_NAME)} as Time Machine's disk. If macOS doesn't let Terminal do the last part, it opens Time Machine settings for you to finish by hand (below).</p>
  </div>
</div>
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('settings')} By hand</div>
  <div class="cl-box-body">
    <ol class="cl-steps">
      <li>Open <b>System Settings &rsaquo; General &rsaquo; Time Machine</b> (on macOS 12 and older: System Preferences &rsaquo; Time Machine).</li>
      <li>Press <b>Add Backup Disk</b> (or <b>+</b>), choose <b>${esc(config.APP_NAME)}</b> (or &ldquo;TimeMachine on ${esc(config.APP_NAME)}&rdquo;) and press <b>Set Up Disk</b>.</li>
      <li>Sign in as <b>Registered User</b> with your backup login:</li>
    </ol>
    ${person ? `<table class="hb-facts hb-login"><tbody>
      <tr><th>User name</th><td class="cl-code">${esc(person.username)}</td></tr>
      <tr><th>Backup password</th><td><details><summary>Show</summary><span class="cl-code hb-pass">${esc(person.smbPassword)}</span></details></td></tr>
      <tr><th>Server</th><td class="cl-code">smb://${esc(smbHost)}/TimeMachine</td></tr>
    </tbody></table>
    <p class="cl-small cl-muted">The backup password is only for Time Machine, so changing your sign-in password never stops backups. If you think someone else knows it:</p>
    <form method="post" action="/setup/new-password" data-confirm="Make a new backup password? Every Mac that backs up as ${esc(person.username)} must be given the new one (Time Machine asks for it).">${hidden(csrf)}<button class="cl-btn cl-btn-small" type="submit" data-confirm-ok="Make a new one">Make a new backup password</button></form>`
    : '<p class="cl-note warn">Your backup login couldn\u2019t be made. Ask your administrator to look at the Storage page.</p>'}
    <p class="cl-small cl-muted">If ${esc(config.APP_NAME)} isn't in the list: in Finder choose Go &rsaquo; Connect to Server, type <span class="cl-code">smb://${esc(smbHost)}/TimeMachine</span>, sign in as above, then try Time Machine again.</p>
  </div>
</div>
<div class="cl-box">
  <div class="cl-box-title">Taking the helper off a Mac</div>
  <div class="cl-box-body"><p>In Terminal:</p>
    <div class="hb-copy"><input class="cl-input hb-rm" value="${esc(removeCommand)}" readonly aria-label="Remove command"><button class="cl-btn" type="button" data-copy=".hb-rm">Copy</button></div>
    <p class="cl-small cl-muted">It asks before taking ${esc(config.APP_NAME)} out of Time Machine. Backups already made stay on the server.</p>
  </div>
</div>`, { csrf, admin });
}

// Storage (administrator): disk, people, the size limit, and the file server.
function storagePage({ csrf, disk, people, maxSize, smb, mdns, connections, flashMsg, flashKind, lanIp }) {
  const used = disk.total ? disk.total - disk.free : 0;
  const pct = disk.total ? Math.round((used / disk.total) * 100) : 0;
  const rows = people.map((p) => `<tr><td><b>${esc(p.displayName)}</b> <span class="cl-small cl-muted">${esc(p.username)}</span></td><td>${p.macs}</td><td>${esc(fmtSize(p.bytes))}</td><td>${p.disabled ? '<span class="hb-warn">Turned off</span>' : 'Can back up'}</td></tr>`).join('');
  const conns = connections.map((c) => `<tr><td>${esc(c.username)}</td><td class="cl-code">${esc(c.ip)}</td><td class="cl-small cl-muted">${esc(c.since ? fmtTime(c.since) : '')}</td></tr>`).join('');
  return shell('Storage', 'storage', `
${flash(flashMsg, flashKind)}
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('server')} Backup disk</div>
  <div class="cl-box-body">
    ${disk.total ? `<div class="hb-bar big"><span style="width:${pct}%"></span></div>
    <p>${esc(fmtSize(used))} used, <b>${esc(fmtSize(disk.free))} free</b> of ${esc(fmtSize(disk.total))}.</p>` : '<p>The backup folder can\u2019t be read.</p>'}
    <form method="post" action="/storage/size" class="hb-row">${hidden(csrf)}
      <label>Each person's backups may use up to <input class="cl-input hb-size" name="size" value="${esc(String(maxSize).replace(/[GT]$/i, ''))}" inputmode="numeric" pattern="[0-9]{1,5}" required></label>
      <select class="cl-input" name="unit" aria-label="Unit"><option value="G"${/T$/i.test(maxSize) ? '' : ' selected'}>GB</option><option value="T"${/T$/i.test(maxSize) ? ' selected' : ''}>TB</option></select>
      <button class="cl-btn" type="submit">Save</button>
    </form>
    <p class="cl-small cl-muted">Time Machine sees a disk of this size, and removes the oldest backups when it's full. Set it to about twice the size of the biggest Mac.</p>
  </div>
</div>
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('people')} People</div>
  ${people.length ? `<table class="cl-table"><thead><tr><th>Person</th><th>Macs</th><th>Space used</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="cl-box-body"><p class="cl-muted">Nobody yet. People get a backup login the first time they sign in here.</p></div>'}
</div>
<div class="cl-box">
  <div class="cl-box-title">${icons.svg('network')} File server</div>
  <div class="cl-box-body">
    <p><span class="hb-dot ${smb.running && !smb.error ? 'ok' : 'bad'}"></span> Time Machine disk (Samba, port 445): ${smb.running && !smb.error ? 'running' : 'not running'}
    &nbsp; <span class="hb-dot ${mdns.running ? 'ok' : 'bad'}"></span> Announced on the network: ${mdns.running ? `yes, as <span class="cl-code">${esc(config.HOST_NAME)}.local</span> (${esc(lanIp)})` : 'no'}</p>
    ${smb.error ? flash(smb.error, 'error') : ''}${mdns.error ? flash(mdns.error, 'error') : ''}
    ${conns ? `<p><b>Connected now</b></p><table class="cl-table"><tbody>${conns}</tbody></table>` : '<p class="cl-small cl-muted">No Mac is connected right now.</p>'}
    <details class="hb-log"><summary>The file server's recent messages</summary><pre>${esc(smb.log.slice(-40).join('\n')) || 'None.'}</pre></details>
  </div>
</div>`, { csrf, admin: true });
}

function activityPage({ csrf, log }) {
  const rows = log.map((l) => `<tr><td class="nowrap cl-muted">${esc(fmtTime(l.at))}</td><td class="hb-grow">${esc(l.text)}</td></tr>`).join('');
  return shell('Activity', 'activity', `
<div class="cl-box">
  <div class="cl-box-title">Activity</div>
  ${log.length ? `<table class="cl-table"><tbody>${rows}</tbody></table>` : '<div class="cl-box-body"><p class="cl-muted">Nothing yet.</p></div>'}
</div>`, { csrf, admin: true });
}

function errorPage({ csrf, admin, title, message }) {
  return shell(title, '', `${flash(message, 'error')}<p><a href="/">Back</a></p>`, { csrf, admin });
}

// The sign-in page design, used by lib/signin.js for its forms.
function signinPage(title, inner) {
  return page(title, `
<div class="cl-signin-page">
  <div class="cl-signin-brand">${brandHtml()}</div>
  <div class="cl-signin-card">
    <h1>${esc(title)}</h1>
    <div class="cl-box-body">${inner}</div>
  </div>
  <div class="cl-signin-foot">Time Machine backups for your Macs &middot; ${esc(BRAND)}</div>
</div>`);
}

module.exports = { signinPage, macsPage, setupPage, storagePage, activityPage, errorPage };
