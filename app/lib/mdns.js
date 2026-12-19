'use strict';
// ============================================================================
// mdns.js — tells Macs on the home network "there's a Time Machine disk
// here" (Bonjour: multicast DNS, RFC 6762, with DNS service discovery,
// RFC 6763; UDP port 5353, group 224.0.0.251).
//
// It announces, and answers questions about:
//   backups.local                       A: this server's home-network address
//   _smb._tcp      "Backups"            a file server on port 445
//   _adisk._tcp    "Backups"            "it holds a Time Machine disk named TimeMachine"
//                                       (dk0=adVN=TimeMachine,adVF=0x82)
//   _device-info._tcp "Backups"         model=TimeCapsule8,119, so Finder shows
//                                       a Time Capsule icon
// That's what makes "Backups" appear in System Settings › General › Time
// Machine › Add Backup Disk, and in Finder's sidebar under Network.
//
// It needs the host's network (network_mode: host), and shares port 5353
// with the server's own responder (Avahi) and the Network app's.
// ============================================================================
const dgram = require('dgram');
const os = require('os');
const config = require('./config');

const GROUP = '224.0.0.251';
const PORT = 5353;
const T = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, NSEC: 47, ANY: 255 };
const HOST_TTL = 120;                  // the address: re-checked every two minutes
const SERVICE_TTL = 4500;              // the services: the usual 75 minutes

const state = { ip: '', running: false, error: '', answered: 0 };

// This server's home-network address: LAN_IP, else the first private IPv4
// address that isn't Docker's (172.17.x.x) or Tailscale's (100.x.x.x).
function lanIp() {
  if (config.LAN_IP) return config.LAN_IP;
  const all = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  return all.find((a) => a.startsWith('192.168.')) || all.find((a) => a.startsWith('10.'))
    || all.find((a) => /^172\.(1[6-9]|2\d|3[01])\./.test(a) && !a.startsWith('172.17.')) || '';
}

// ---------- DNS messages ----------
function readName(buf, off) {
  const labels = [];
  let jumped = false;
  let next = off;
  for (let guard = 0; guard < 128; guard++) {
    if (off >= buf.length) throw new Error('short');
    const len = buf[off];
    if (len === 0) { if (!jumped) next = off + 1; return [labels.join('.'), next]; }
    if ((len & 0xc0) === 0xc0) { if (!jumped) next = off + 2; off = ((len & 0x3f) << 8) | buf[off + 1]; jumped = true; continue; }
    labels.push(buf.toString('utf8', off + 1, off + 1 + len));
    off += 1 + len;
  }
  throw new Error('loop');
}
// "Backups._smb._tcp.local" → length-prefixed labels. The instance name (first
// label) may contain dots or spaces, so names are given as arrays of labels.
function writeName(labels) {
  const parts = labels.map((l) => { const b = Buffer.from(l, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]); });
  return Buffer.concat([...parts, Buffer.from([0])]);
}
const key = (labels) => labels.join('.').toLowerCase();
function record(labels, type, rdata, { flush, ttl }) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(flush ? 0x8001 : 0x0001, 2);   // class IN, with the cache-flush bit for records only we own
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([writeName(labels), head, rdata]);
}
function txt(strings) {
  if (!strings.length) return Buffer.from([0]);
  return Buffer.concat(strings.map((s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]); }));
}
function srv(port, target) {
  const b = Buffer.alloc(6);
  b.writeUInt16BE(0, 0); b.writeUInt16BE(0, 2); b.writeUInt16BE(port, 4);   // priority, weight, port
  return Buffer.concat([b, writeName(target)]);
}
function message({ id = 0, questions = [], answers = [], additionals = [] }) {
  const h = Buffer.alloc(12);
  h.writeUInt16BE(id, 0);
  h.writeUInt16BE(0x8400, 2);
  h.writeUInt16BE(questions.length, 4);
  h.writeUInt16BE(answers.length, 6);
  h.writeUInt16BE(0, 8);
  h.writeUInt16BE(additionals.length, 10);
  return Buffer.concat([h, ...questions, ...answers, ...additionals]);
}

// ---------- What we announce ----------
// Every record, as { name: [labels], type, data, flush, ttl }. `ttl0` = goodbye.
function records(ttl0 = false) {
  const host = [config.HOST_NAME, 'local'];
  const inst = config.APP_NAME;
  const svc = (type) => [type, '_tcp', 'local'];
  const ip = state.ip;
  const R = [];
  const add = (name, type, data, flush, ttl) => R.push({ name, type, data, flush, ttl: ttl0 ? 0 : ttl });
  add(host, T.A, Buffer.from(ip.split('.').map(Number)), true, HOST_TTL);
  for (const type of ['_smb', '_adisk', '_device-info']) {
    add(['_services', '_dns-sd', '_udp', 'local'], T.PTR, writeName(svc(type)), false, SERVICE_TTL);
    add(svc(type), T.PTR, writeName([inst, ...svc(type)]), false, SERVICE_TTL);
  }
  add([inst, ...svc('_smb')], T.SRV, srv(445, host), true, HOST_TTL);
  add([inst, ...svc('_smb')], T.TXT, txt([]), true, SERVICE_TTL);
  add([inst, ...svc('_adisk')], T.SRV, srv(9, host), true, HOST_TTL);
  add([inst, ...svc('_adisk')], T.TXT, txt(['sys=waMa=0,adVF=0x100', `dk0=adVN=TimeMachine,adVF=0x82`]), true, SERVICE_TTL);
  add([inst, ...svc('_device-info')], T.TXT, txt(['model=TimeCapsule8,119']), true, SERVICE_TTL);
  return R;
}
const wire = (r, legacy) => record(r.name, r.type, r.data, legacy ? { flush: false, ttl: Math.min(r.ttl, 10) } : r);

// ---------- The responder ----------
let sock = null;

function onMessage(buf, rinfo) {
  try {
    if (buf.length < 12 || !state.ip) return;
    if (buf.readUInt16BE(2) & 0x8000) return;              // someone else's answer
    const qd = buf.readUInt16BE(4);
    const legacy = rinfo.port !== PORT;                    // a one-shot question (e.g. "dig -p 5353"): answer it directly
    const all = records();
    const answers = new Set();
    const extra = new Set();
    const questions = [];
    let off = 12;
    for (let i = 0; i < qd && i < 32; i++) {
      const [name, next] = readName(buf, off);
      const type = buf.readUInt16BE(next);
      off = next + 4;
      const n = name.toLowerCase();
      const hits = all.filter((r) => key(r.name) === n && (type === T.ANY || r.type === type));
      if (!hits.length) {
        // Asked for an IPv6 address of backups.local: say there is none (NSEC), so the Mac doesn't wait.
        if (type === T.AAAA && n === `${config.HOST_NAME}.local`) {
          answers.add(record([config.HOST_NAME, 'local'], T.NSEC, Buffer.concat([writeName([config.HOST_NAME, 'local']), Buffer.from([0, 1, 0x40])]), { flush: !legacy, ttl: legacy ? 10 : HOST_TTL }));
          questions.push(Buffer.concat([writeName(name.split('.')), buf.subarray(next, next + 4)]));
        }
        continue;
      }
      questions.push(Buffer.concat([writeName(name.split('.')), buf.subarray(next, next + 4)]));
      for (const r of hits) {
        answers.add(r);
        // Helpful extras: for a service list, the instance's SRV/TXT and our address.
        if (r.type === T.PTR) for (const x of all) if (x.type !== T.PTR && (key(x.name) === key(readName(r.data, 0)[0].split('.')) || x.type === T.A)) extra.add(x);
        if (r.type === T.SRV) for (const x of all) if (x.type === T.A) extra.add(x);
      }
    }
    if (!answers.size) return;
    for (const a of answers) extra.delete(a);
    state.answered++;
    const toWire = (r) => (Buffer.isBuffer(r) ? r : wire(r, legacy));
    if (legacy) sock.send(message({ id: buf.readUInt16BE(0), questions, answers: [...answers].map(toWire) }), rinfo.port, rinfo.address);
    else sock.send(message({ answers: [...answers].map(toWire), additionals: [...extra].map(toWire) }), PORT, GROUP);
  } catch { /* a malformed packet: ignore it */ }
}

// Tell the network about everything now, twice, a second apart.
function announce() {
  if (!sock || !state.ip) return;
  const pkt = message({ answers: records().map((r) => wire(r, false)) });
  const send = () => { try { sock.send(pkt, PORT, GROUP); } catch { /* ignore */ } };
  send();
  setTimeout(send, 1000).unref();
}
// Say goodbye (records with a lifetime of 0) when the app stops, so the
// disk disappears from Macs' lists at once.
function goodbye() {
  if (!sock || !state.ip) return;
  try { sock.send(message({ answers: records(true).map((r) => wire(r, false)) }), PORT, GROUP); } catch { /* ignore */ }
}

function start() {
  state.ip = lanIp();
  if (!state.ip) { state.error = 'This server\u2019s home-network address couldn\u2019t be found. Set LAN_IP.'; return; }
  sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', onMessage);
  sock.on('error', (e) => { state.error = `Announcements stopped: ${e.message}`; state.running = false; });
  sock.bind(PORT, () => {
    try {
      sock.addMembership(GROUP, state.ip);
      sock.setMulticastInterface(state.ip);
      sock.setMulticastTTL(255);
      sock.setMulticastLoopback(true);
      state.running = true;
      state.error = '';
      announce();
      setInterval(announce, 20 * 60e3).unref();          // now and then, for Macs that missed it
    } catch (e) {
      state.error = `Couldn't join the home network's Bonjour group: ${e.message}. Is the app using the host's network?`;
    }
  });
}

module.exports = { start, announce, goodbye, state, lanIp };
