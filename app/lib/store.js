'use strict';
// ============================================================================
// store.js — Backups' data file, /data/backups.json (readable by this app
// only, because it holds the backup passwords and the Macs' key hashes):
//
//   people: { "noah": {
//       username, displayName,
//       smbPassword,            // the password for the Time Machine disk (made by Backups;
//                               // separate from the sign-in password, so changing that
//                               // never breaks backups)
//       disabled,               // true = turned off (removed or turned off in Accounts)
//       createdAt } }
//   macs: { "<id>": {
//       id, owner,              // the person whose backups these are
//       name, model, os, hwUuid, // from the Mac at set-up
//       keyHash,                // SHA-256 of the helper's key (the key stays on the Mac)
//       registeredAt, lastReport,
//       status: { running, phase, percent, bytes, totalBytes, timeRemaining, at },
//       destinations: [ "Backups", ... ],   // Time Machine disks the Mac has
//       commands: [ { id, action, at, state, code, output, doneAt } ] } }
//   settings: { maxSize: "500G" }
//   log: [{ at, text }]          // the newest 300 events
//
// Written safely: to a temporary file first, then renamed over the old one.
// ============================================================================
const fs = require('fs');
const path = require('path');
const config = require('./config');

const FILE = path.join(config.DATA_DIR, 'backups.json');
let state = null;

function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { state = {}; }
  state.people = state.people && typeof state.people === 'object' ? state.people : {};
  state.macs = state.macs && typeof state.macs === 'object' ? state.macs : {};
  state.settings = { maxSize: config.MAX_SIZE, ...(state.settings || {}) };
  state.log = Array.isArray(state.log) ? state.log : [];
  return state;
}
function save() {
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(state, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
// Change and save: store.update(s => { ... }).
function update(fn) {
  load();
  const r = fn(state);
  save();
  return r;
}
// Add a line to the activity list (the newest 300 are kept).
function event(text) {
  update((s) => { s.log.unshift({ at: new Date().toISOString(), text }); s.log.length = Math.min(s.log.length, 300); });
  console.log(text);
}

module.exports = { load, save, update, event };
