'use strict';
// ============================================================================
// config.js — every setting Backups (codename Hunsford) reads from its
// environment. All are optional; the defaults suit the ZimaOS install.
// ============================================================================

// An environment variable, trimmed, or a default.
function env(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
}

module.exports = {
  APP_NAME: env('APP_NAME', 'Backups'),                    // name in the header, and the disk's name on Macs
  WEB_PORT: Number(env('WEB_PORT', '8093')),               // the pages and the Macs' helper API
  DATA_DIR: env('DATA_DIR', '/data'),                      // settings, the Macs list, Samba's own files
  BACKUP_DIR: env('BACKUP_DIR', '/backups'),               // where the backups go: one folder per person
  LAN_IP: env('LAN_IP', ''),                               // this server's home-network address (found by itself if empty)
  HOST_NAME: env('HOST_NAME', 'backups').toLowerCase(),    // announced as <HOST_NAME>.local
  MAX_SIZE: env('MAX_SIZE', '500G'),                       // the starting size limit per person (changeable on the Storage page)
  SMB: env('SMB', 'true') !== 'false',                     // false = don't run the file server (pages only)
  ALLOW_PUBLIC: env('ALLOW_PUBLIC', 'false') === 'true',   // false: only home-network and VPN addresses may connect
  WEBMAIL_URL: env('WEBMAIL_URL', ''),                     // sign in with WebMail accounts (if no Accounts)
  ACCOUNTS_URL: env('ACCOUNTS_URL', ''),                   // sign in with home accounts (checked before WEBMAIL_URL)
};
