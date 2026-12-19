'use strict';
// ============================================================================
// bundles.js — what's on the backup disk.
//
// Time Machine keeps each Mac's backups in one "bundle" folder in the
// person's folder: BACKUP_DIR/<user>/<Computer name>.sparsebundle (or
// .backupbundle on newer macOS). Inside it:
//   com.apple.TimeMachine.MachineID.plist        which Mac (its hardware UUID)
//   com.apple.TimeMachine.SnapshotHistory.plist  the date of every backup
//   bands/                                       the disk image itself, in pieces
// This file reads those (never changes them) every ten minutes, so the pages
// can show each Mac's last backup and size even for Macs set up by hand,
// without the helper.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');

let list = [];                 // [{ owner, name, file, path, hwUuid, lastBackup, backups, sizeBytes, modified }]
let scannedAt = 0;
const sizes = new Map();       // path → { bytes, at }: "du" is slow on big bundles, so sizes are refreshed hourly

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// The size of a folder in bytes ("du -sk"), or null.
function du(p) {
  return new Promise((resolve) => {
    execFile('du', ['-sk', p], { timeout: 120000 }, (err, out) => {
      const kb = Number(String(out || '').split(/\s/)[0]);
      resolve(err || Number.isNaN(kb) ? null : kb * 1024);
    });
  });
}

// One bundle's details.
async function readBundle(owner, file) {
  const p = path.join(config.BACKUP_DIR, owner, file);
  const machine = readText(path.join(p, 'com.apple.TimeMachine.MachineID.plist')) || readText(path.join(p, 'com.apple.TimeMachine.MachineID.bckup'));
  const history = readText(path.join(p, 'com.apple.TimeMachine.SnapshotHistory.plist'));
  const uuid = /<key>com\.apple\.backupd\.HostUUID<\/key>\s*<string>([^<]+)<\/string>/.exec(machine);
  // Every <date> in the history is a finished backup.
  const dates = [...history.matchAll(/<date>([^<]+)<\/date>/g)].map((m) => Date.parse(m[1])).filter((t) => !Number.isNaN(t));
  let modified = 0;
  try { modified = fs.statSync(path.join(p, 'bands')).mtimeMs; } catch { try { modified = fs.statSync(p).mtimeMs; } catch { /* gone */ } }
  let size = sizes.get(p);
  if (!size || Date.now() - size.at > 3600e3) {
    const bytes = await du(p);
    size = { bytes, at: Date.now() };
    sizes.set(p, size);
  }
  return {
    owner,
    name: file.replace(/\.(sparsebundle|backupbundle)$/i, ''),
    file,
    path: p,
    hwUuid: uuid ? uuid[1].trim().toUpperCase() : '',
    lastBackup: dates.length ? new Date(Math.max(...dates)).toISOString() : null,
    backups: dates.length,
    sizeBytes: size.bytes,
    modified: modified ? new Date(modified).toISOString() : null,
  };
}

// Look at every person's folder.
async function scan() {
  const out = [];
  let owners = [];
  try { owners = fs.readdirSync(config.BACKUP_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { owners = []; }
  for (const owner of owners) {
    let files = [];
    try { files = fs.readdirSync(path.join(config.BACKUP_DIR, owner)).filter((f) => /\.(sparsebundle|backupbundle)$/i.test(f)); } catch { files = []; }
    for (const f of files) {
      try { out.push(await readBundle(owner, f)); } catch (e) { console.error(`reading ${owner}/${f}:`, e.message); }
    }
  }
  list = out;
  scannedAt = Date.now();
  return list;
}

// How full the backup disk is: { total, free } in bytes.
function disk() {
  try {
    const s = fs.statfsSync(config.BACKUP_DIR);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch { return { total: 0, free: 0 }; }
}

// Delete one bundle (all of one Mac's backups). Only from the Macs page, by an administrator.
function remove(owner, file) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(owner) || !/\.(sparsebundle|backupbundle)$/i.test(file) || file.includes('/') || file.startsWith('.')) throw new Error('Not a backup.');
  const p = path.join(config.BACKUP_DIR, owner, file);
  fs.rmSync(p, { recursive: true, force: true });
  sizes.delete(p);
  list = list.filter((b) => b.path !== p);
}

module.exports = { scan, list: () => list, scannedAt: () => scannedAt, disk, remove };
