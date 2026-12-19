'use strict';
// ============================================================================
// samba.js — the Time Machine disk: a Samba file server (smbd) that Macs
// back up to over the network, run and configured by this app.
//
//  • One share, "TimeMachine". Each person who connects sees only their own
//    folder, BACKUP_DIR/<user name> (Samba fills in %U with the user name it
//    signed in, in lower case). Apple's "fruit" module makes the share
//    behave like a Time Capsule: Macs list it as a backup disk, and it
//    reports a disk size of at most the limit set on the Storage page.
//  • Each person gets a Samba login with the same user name and a separate
//    "backup password" made by this app. It is kept apart from their sign-in
//    password on purpose: changing that never stops backups.
//  • Samba needs a system account for each login, so the container gets one
//    per person (no home folder, no shell). Files are all written as one
//    account, "timemachine" (user and group 2000 on the server's disk).
//  • Samba's own files (its password database) live in DATA_DIR/samba, so
//    they survive updates.
//
// Port 445 must be free: on ZimaOS, turn off the dashboard's own file
// sharing (Samba) on this server first.
// ============================================================================
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const store = require('./store');
const U = require('./util');

const DIR = path.join(config.DATA_DIR, 'samba');
const CONF = path.join(DIR, 'smb.conf');
const SHARE = 'TimeMachine';
const OWNER_ID = 2000;                 // the "timemachine" user and group that own the backup files
const GROUP = 'tmusers';               // everyone allowed to connect
const NOT_ALLOWED = new Set(['root', 'nobody', 'timemachine', 'node', 'daemon', 'bin', 'sys', 'sshd', 'tmusers']);

const state = { running: false, error: '', log: [], startedAt: null, restarts: 0 };
let child = null;
let stopping = false;

// Run a program; resolves { code, out } (never rejects). `input` goes to its stdin.
function run(cmd, args, input) {
  return new Promise((resolve) => {
    const p = execFile(cmd, args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || '') + String(stderr || '') });
    });
    if (input !== undefined) { p.stdin.end(input); }
  });
}

// Keep the last 60 lines Samba printed, for the Storage page.
function note(line) {
  for (const l of String(line).split('\n')) {
    if (!l.trim()) continue;
    state.log.push(l.slice(0, 300));
    if (state.log.length > 60) state.log.shift();
    if (/bind failed|Address in use|No sockets available/i.test(l)) {
      state.error = 'Port 445 is already used by another file-sharing service on this server. On ZimaOS, turn off its own file sharing (Samba) on this server, then restart Backups.';
    }
  }
}

// ---- Samba's settings file ----
function confText() {
  const max = store.load().settings.maxSize || config.MAX_SIZE;
  return `# Written by ${config.APP_NAME} (lib/samba.js). Changes here are replaced.
[global]
  server string = ${config.APP_NAME}
  netbios name = ${config.HOST_NAME.toUpperCase().slice(0, 15)}
  workgroup = WORKGROUP
  server role = standalone server
  security = user
  map to guest = never
  # SMB 2 and later only, port 445 only, no old Windows network browsing.
  server min protocol = SMB2_10
  disable netbios = yes
  smb ports = 445
  # Only your own network and VPN (Tailscale) may connect.
  hosts allow = 127.0.0.1 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10
  hosts deny = ALL
  # Samba's own files, kept with the app's data.
  passdb backend = tdbsam:${DIR}/private/passdb.tdb
  private dir = ${DIR}/private
  lock directory = ${DIR}/lock
  state directory = ${DIR}/state
  cache directory = ${DIR}/cache
  pid directory = /run/samba
  # No printers.
  load printers = no
  printing = bsd
  printcap name = /dev/null
  disable spoolss = yes
  # This app announces the disk itself (lib/mdns.js).
  multicast dns register = no
  log level = 1
  # Behave like an Apple Time Capsule for Macs.
  vfs objects = catia fruit streams_xattr
  fruit:metadata = stream
  fruit:model = TimeCapsule8,119
  fruit:posix_rename = yes
  fruit:veto_appledouble = no
  fruit:nfs_aces = no
  fruit:wipe_intentionally_left_blank_rfork = yes
  fruit:delete_empty_adfiles = yes

[${SHARE}]
  comment = Time Machine backups
  # Each person's own folder (made by the app when they're added).
  path = ${config.BACKUP_DIR}/%U
  valid users = @${GROUP}
  force user = timemachine
  force group = timemachine
  read only = no
  browseable = yes
  create mask = 0600
  directory mask = 0700
  fruit:time machine = yes
  # The most each person's backups may use. Time Machine removes the oldest
  # backups when it gets there.
  fruit:time machine max size = ${max}
  durable handles = yes
  kernel oplocks = no
  kernel share modes = no
  posix locking = no
`;
}
function writeConf() {
  fs.mkdirSync(DIR, { recursive: true });
  for (const d of ['private', 'lock', 'state', 'cache']) fs.mkdirSync(path.join(DIR, d), { recursive: true, mode: 0o700 });
  fs.mkdirSync('/run/samba', { recursive: true });
  fs.writeFileSync(CONF, confText(), { mode: 0o644 });
}
// Re-read the settings without dropping connections.
function reload() {
  writeConf();
  if (child) child.kill('SIGHUP');
}

// ---- system accounts ----
async function ensureSystemAccounts() {
  if ((await run('getent', ['group', 'timemachine'])).code) await run('addgroup', ['-g', String(OWNER_ID), 'timemachine']);
  if ((await run('id', ['-u', 'timemachine'])).code) await run('adduser', ['-D', '-H', '-s', '/sbin/nologin', '-u', String(OWNER_ID), '-G', 'timemachine', 'timemachine']);
  if ((await run('getent', ['group', GROUP])).code) await run('addgroup', ['-g', String(OWNER_ID + 1), GROUP]);
  fs.mkdirSync(config.BACKUP_DIR, { recursive: true });
}

// A user name Samba and the system will take.
const usable = (u) => /^[a-z0-9][a-z0-9._-]{0,31}$/.test(u) && !NOT_ALLOWED.has(u);

// Make sure `username` can back up: a system account, their folder, and a
// Samba login with their backup password. Returns their record.
async function ensurePerson(username, displayName) {
  username = String(username || '').toLowerCase();
  if (!usable(username)) throw new Error(`"${username}" can't be used as a backup user name.`);
  let p = store.load().people[username];
  if (!p) {
    p = store.update((s) => (s.people[username] = { username, displayName: displayName || username, smbPassword: U.randomPassword(), disabled: false, createdAt: new Date().toISOString() }));
    store.event(`Made a backup login for ${displayName || username}`);
  } else if (displayName && p.displayName !== displayName) {
    store.update(() => { p.displayName = displayName; });
  }
  if (!config.SMB) return p;
  if ((await run('id', ['-u', username])).code) await run('adduser', ['-D', '-H', '-s', '/sbin/nologin', '-G', GROUP, username]);
  await run('addgroup', [username, GROUP]);                                  // also for accounts that already existed
  const folder = path.join(config.BACKUP_DIR, username);
  fs.mkdirSync(folder, { recursive: true });
  fs.chownSync(folder, OWNER_ID, OWNER_ID);
  fs.chmodSync(folder, 0o700);
  const r = await run('smbpasswd', ['-c', CONF, '-s', '-a', username], `${p.smbPassword}\n${p.smbPassword}\n`);
  if (r.code) throw new Error(`Samba didn't accept the login: ${r.out.trim()}`);
  await run('smbpasswd', ['-c', CONF, p.disabled ? '-d' : '-e', username]);
  return p;
}

// Turn a backup login off (people removed in Accounts) or back on.
async function setDisabled(username, disabled) {
  const p = store.load().people[username];
  if (!p || Boolean(p.disabled) === disabled) return;
  store.update(() => { p.disabled = disabled; });
  if (config.SMB) await run('smbpasswd', ['-c', CONF, disabled ? '-d' : '-e', username]);
  store.event(`${disabled ? 'Turned off' : 'Turned back on'} backups for ${p.displayName}`);
}

// A new backup password (the person's Macs must be given it again).
async function newPassword(username) {
  const p = store.load().people[username];
  if (!p) throw new Error('No backup login.');
  store.update(() => { p.smbPassword = U.randomPassword(); });
  await ensurePerson(username, p.displayName);
  store.event(`Made a new backup password for ${p.displayName}`);
  return p;
}

// ---- the file server itself ----
function startSmbd() {
  if (stopping) return;
  state.error = '';
  child = spawn('smbd', ['--foreground', '--no-process-group', '--debug-stdout', `--configfile=${CONF}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  state.running = true;
  state.startedAt = Date.now();
  child.stdout.on('data', (d) => note(d));
  child.stderr.on('data', (d) => note(d));
  child.on('error', (e) => { note(`smbd: ${e.message}`); state.error = `The file server couldn't start: ${e.message}`; });
  child.on('exit', (code, signal) => {
    state.running = false;
    child = null;
    if (stopping) return;
    note(`smbd stopped (${signal || 'code ' + code}); starting it again in ${Math.min(60, 5 * (state.restarts + 1))} seconds`);
    state.restarts++;
    setTimeout(startSmbd, Math.min(60, 5 * state.restarts) * 1000).unref();
  });
}

async function start() {
  if (!config.SMB) { state.error = 'The file server is switched off (SMB=false).'; return; }
  try {
    writeConf();
    await ensureSystemAccounts();
    for (const p of Object.values(store.load().people)) {
      try { await ensurePerson(p.username, p.displayName); } catch (e) { note(`${p.username}: ${e.message}`); }
    }
    startSmbd();
  } catch (e) {
    state.error = `The file server couldn't start: ${e.message}`;
  }
}
function stop() {
  stopping = true;
  if (child) child.kill('SIGTERM');
}

// Who is connected now: [{ username, ip, since }]. Uses smbstatus.
async function connections() {
  if (!config.SMB || !state.running) return [];
  const r = await run('smbstatus', ['-c', CONF, '-b', '-j']);
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
    return Object.values(j.sessions || {}).map((s) => ({
      username: String(s.username || '').toLowerCase(),
      ip: String(s.remote_machine || s.hostname || '').replace(/^ipv4:|:\d+$/g, ''),
      since: s.session_start || s.connected_at || '',
    }));
  } catch { return []; }
}

module.exports = { start, stop, reload, ensurePerson, setDisabled, newPassword, connections, state, SHARE, usable };
