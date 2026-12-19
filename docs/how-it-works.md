# How Hunsford Backups works

## The Time Machine disk (lib/samba.js)

Time Machine can back up to a network disk that speaks SMB and says it
supports Time Machine. Backups runs **Samba** (`smbd`) for that, configured
by the app in `DATA_DIR/samba/smb.conf`:

- one share, `TimeMachine`, whose folder is `BACKUP_DIR/%U`: Samba fills in
  the signed-in user name (lower case), so each person sees only their own
  folder;
- Apple's `fruit` module (with `catia` and `streams_xattr`) makes the share
  behave like a Time Capsule: `fruit:time machine = yes` lets Macs pick it,
  and `fruit:time machine max size` makes it look no bigger than the limit,
  so Time Machine removes old backups before one person fills the server;
- SMB 2 and newer only, port 445 only, and only home-network and VPN
  (Tailscale) addresses may connect;
- every file is written as one account, `timemachine` (user and group 2000),
  readable only by it.

Each person gets a **backup login**: their user name, and a random password
made by Backups (24 letters and digits). It's separate from their sign-in
password, so changing that never interrupts backups. Samba needs a system
account behind each login, so the container makes one per person (no home
folder, no shell) and adds it to the `tmusers` group, the only one allowed
to connect. Samba's password database is in `DATA_DIR/samba/private`, so it
survives updates; the system accounts are made again at each start.

The app starts `smbd` itself and starts it again if it stops. Port 445 must
be free: on ZimaOS, turn off the dashboard's own file sharing first. If it
isn't, the Macs and Storage pages say so.

## Being found by Macs (lib/mdns.js)

Macs look for Time Machine disks with Bonjour (multicast DNS service
discovery, RFC 6762/6763). Backups announces, and answers questions about:

| Name | Record | Meaning |
| --- | --- | --- |
| `backups.local` | A | this server's address |
| `_smb._tcp.local` → `Backups._smb._tcp.local` | PTR, SRV, TXT | a file server on port 445 |
| `_adisk._tcp.local` → `Backups._adisk._tcp.local` | PTR, SRV, TXT `sys=waMa=0,adVF=0x100`, `dk0=adVN=TimeMachine,adVF=0x82` | it holds a Time Machine disk called TimeMachine |
| `_device-info._tcp.local` → `Backups._device-info._tcp.local` | TXT `model=TimeCapsule8,119` | show a Time Capsule icon |

That's what puts **Backups** in Time Machine's Add Backup Disk list and in
Finder's sidebar. Everything is announced at start and every 20 minutes,
and a "goodbye" (lifetime 0) is sent when the app stops. The responder
shares port 5353 with the server's own Bonjour (Avahi) and the Network app.

## What's on the disk (lib/bundles.js)

Each Mac's backups are one bundle folder in its owner's folder:
`<Computer name>.sparsebundle` (or `.backupbundle`). Every ten minutes the
app reads, without changing anything:

- `com.apple.TimeMachine.MachineID.plist`: the Mac's hardware UUID, to match
  the bundle with a listed Mac;
- `com.apple.TimeMachine.SnapshotHistory.plist`: the date of every backup
  kept (the newest is "last backup");
- the bundle's size (`du`, refreshed hourly).

So a Mac set up by hand, without the helper, still shows when it last
backed up and how much space it uses.

## Setting up a Mac and the helper (lib/scripts.js)

`/mac/setup.sh`, run in Terminal with `curl -fsSL … | bash`:

1. asks for the person's user name and password (read from the keyboard,
   since the script itself arrives through the pipe);
2. sends them, with the Mac's name, model, macOS version and hardware UUID,
   to `POST /api/mac/register`. Backups checks the sign-in exactly as its
   sign-in page does, makes the person's backup login if needed, lists the
   Mac, and answers with the backup login and a new random **key** for the
   helper (Backups keeps only a SHA-256 of it);
3. installs the helper: `~/Library/Application Support/Home Backups/helper.sh`
   with its key in `config` (readable by the person only), and a LaunchAgent
   that runs it every two minutes;
4. with the person's OK, runs `sudo tmutil setdestination -a smb://…` and
   `sudo tmutil enable`. If macOS refuses (Terminal lacks Full Disk Access),
   it opens Time Machine settings and says what to choose.

The helper sends `tmutil status` (running, phase, percent, bytes, time left)
and `tmutil destinationinfo` (the Mac's backup disks, with any password
removed) to `POST /api/mac/report`. The answer lists requests from the pages
(`COMMAND <id> backup` or `stop`); the helper runs `tmutil startbackup --auto`
or `tmutil stopbackup` and reports how it went to `POST /api/mac/result`.
Requests not picked up within 15 minutes are marked as failed. If the Mac
was removed from the list, the answer is `FORGET` and the helper removes
itself. `/mac/remove.sh` removes the helper by hand, and asks before taking
the disk out of Time Machine.

The helper can't read Time Machine's own settings file (macOS protects it),
which is why "last backup" comes from the bundle on the server.

## Signing in

Backups uses the shared `lib/signin.js`: Accounts (`ACCOUNTS_URL`), then
WebMail (`WEBMAIL_URL`), then its own admin password. Everyone who may use
Backups manages their own Macs; administrators see every Mac, the Storage
and Activity pages, and can delete backups. With Accounts, every ten minutes
the backup logins of people who may no longer use Backups are turned off
(and turned back on if they get access again).
