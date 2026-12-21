# Hunsford Backups

**Backups** (codename Hunsford) turns your home server into a Time Machine
disk for the Macs at home, with pages to set Macs up and keep an eye on them.

- **A Time Machine disk Macs find by themselves.** It shows up in System
  Settings › General › Time Machine › Add Backup Disk as **Backups**, like an
  Apple Time Capsule (Samba with Apple's "fruit" extensions, announced with
  Bonjour).
- **Everyone has their own space.** Each person backs up to their own folder
  with their own backup login, and sees only their own backups. A size limit
  per person keeps one Mac from filling the disk.
- **Set up a Mac in one step.** One Terminal command signs in, lists the Mac,
  installs a small helper and adds the disk to Time Machine. Or set it up by
  hand with the user name and backup password shown on the page.
- **See every Mac at a glance.** When each last backed up (green today,
  yellow this week, red older), how much space it uses, and live progress
  while a backup runs.
- **Back up now / Stop** from the pages: the helper on the Mac picks it up
  within two minutes.
- **Storage page** for the administrator: free space, space per person, the
  size limit, the file server's state and who is connected.
- **Sign in with your home account** (Accounts or WebMail), or Backups' own
  admin password. People turned off in Accounts can't back up any more.
- A classic late-2000s look (the "Classic Live" theme shared with the other
  home apps: [Pemberley WebMail](https://github.com/Dalexen/pemberley-webmail),
  [Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts),
  [Netherfield NetBoot](https://github.com/Dalexen/netherfield-netboot),
  [Rosings Arcade](https://github.com/Dalexen/rosings-arcade),
  [Longbourn Podcasts](https://github.com/Dalexen/longbourn-podcasts),
  [Lambton Wiki](https://github.com/Dalexen/lambton-wiki) and
  [Meryton Network](https://github.com/Dalexen/meryton-network)).
- Plain Node.js with no npm packages, plus Samba; every line is commented.


## What's new in 1.1.0

- **Updates itself**: an Updates page for administrators checks GitHub for new releases, installs one with a click, and can install them by itself at night (3–5 a.m.).
- **Remember this computer**: a box on the sign-in page keeps you signed in on that device for 30 days.

## Before you install: free up port 445

Macs connect to file servers on port 445, and only one program can use it.
On ZimaOS or CasaOS, turn off the dashboard's own file sharing (Samba) on
the server you install Backups on. (Use a server that doesn't share other
folders, or move those shares to another server first.)

## Install on ZimaOS or CasaOS

App Store › Custom install › **Import**, paste [zimaos/compose.yaml](zimaos/compose.yaml),
change `LAN_IP`, `ACCOUNTS_URL` / `WEBMAIL_URL` and the backup folder to suit
your server, Install. Open `http://<server>:8093`.

## Install with Docker Compose

```bash
git clone https://github.com/Dalexen/hunsford-backups.git
cd hunsford-backups
docker compose up -d
```

The container must use the host's network (`network_mode: host`, already
set) for port 445 and Bonjour.

## Setting up a Mac

Sign in to Backups on the Mac, open **Set up a Mac**, and paste the command
into Terminal:

```bash
curl -fsSL http://backups.local:8093/mac/setup.sh | bash
```

It asks for your user name and password, then for the Mac's own password
to add the disk to Time Machine. If macOS doesn't let Terminal do that (it
needs Full Disk Access), it opens Time Machine settings: choose **Add Backup
Disk › Backups** and sign in with the user name and backup password it showed.

## Settings

As environment variables, all optional:

| Variable | Default | What it does |
| --- | --- | --- |
| `LAN_IP` | found by itself | This server's home-network address, announced to Macs. |
| `HOST_NAME` | `backups` | The disk's network name: `backups.local`. |
| `MAX_SIZE` | `500G` | The starting size limit per person (`G` or `T`); change it later on the Storage page. |
| `BACKUP_DIR` | `/backups` | Where the backups go, one folder per person. |
| `DATA_DIR` | `/data` | Settings, the list of Macs, sign-ins and Samba's own files. |
| `WEB_PORT` | `8093` | The pages and the Macs' helper API. |
| `ACCOUNTS_URL` | (none) | The Accounts app's address, to sign in with home accounts. |
| `WEBMAIL_URL` | (none) | WebMail's address, to sign in with WebMail accounts (if no Accounts). |
| `SMB` | `true` | `false` runs only the pages, without the file server. |
| `ALLOW_PUBLIC` | `false` | `true` answers any address (not recommended). |
| `APP_NAME` | `Backups` | The name in the header, and the disk's name on Macs. |

## Documentation

- [docs/how-it-works.md](docs/how-it-works.md): the Time Machine disk, Bonjour, the Mac helper and signing in.
- [docs/files.md](docs/files.md): a guide to every file.

## The other home apps

**On its own.** Without `ACCOUNTS_URL` or `WEBMAIL_URL`, Backups needs
nothing else: the first visit shows a welcome screen that says what it
does, and offers two ways to start: choose a password for its
administrator (then a short list of where to start), or type the address of
your Accounts app to sign in with home accounts.

**With Accounts.** People added in Accounts with a one-time password choose
their own password right on Backups's sign-in page, at their first sign-in.

Backups shares the "Classic Live" look and the home accounts with [Pemberley WebMail](https://github.com/Dalexen/pemberley-webmail), [Gracechurch Accounts](https://github.com/Dalexen/gracechurch-accounts), [Netherfield NetBoot](https://github.com/Dalexen/netherfield-netboot), [Rosings Arcade](https://github.com/Dalexen/rosings-arcade), [Longbourn Podcasts](https://github.com/Dalexen/longbourn-podcasts), [Lambton Wiki](https://github.com/Dalexen/lambton-wiki), [Meryton Network](https://github.com/Dalexen/meryton-network) and [Kympton Virtual Machines](https://github.com/Dalexen/kympton-vms).
Your own apps can sign people in with the same accounts through the
[Accounts API](https://github.com/Dalexen/gracechurch-accounts-api).

## License

MIT, see [LICENSE](LICENSE).
