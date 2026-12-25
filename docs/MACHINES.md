# Machines, and Majarra on your phone

Owner's ask (2026-12-19): bots should be able to work on another machine (WSL, your own Linux or
Windows server, a Docker container), and Majarra should run on a Linux server that you reach
from your phone. This is the first version of both.

## Machines

Settings > Advanced > **Machines** lists where your bots can work. **This PC** is always there.
You can add:

| Kind | What Majarra runs | What you set up first |
|---|---|---|
| WSL | `wsl.exe -d <distro> --exec sh -lc …` | A distro (`wsl --install`). Bots see this PC's folders under `/mnt`. |
| Server over SSH | `ssh -T -o BatchMode=yes … -- user@host '<quoted command>'` | Your own key (below). Linux servers run bots; a Windows server can be checked and opened in a terminal only, for now. |
| Docker container | `docker [--context C] exec -i <container> sh -lc …` | A running container; a Docker context for a remote engine if you want one. |

Pick one per bot in its editor (**Works on**). A chat can also have its own pick
(`machine.setForThread`; the chat screen has no picker yet). The chat's pick wins over its bot's;
with neither, the bot works on this PC.

What runs there: the bot's CLI (Claude Code, Codex, or an ACP agent such as Copilot, OpenCode,
Antigravity, Grok Build or Cursor) and so every shell command it runs, and the chat's terminal.
Each CLI must be **installed and signed in on that machine by you**, with your own subscription.
Majarra never copies a sign-in, a token or a key there. **Check** on a machine says whether it
answers and which of those CLIs it finds (`command -v` on Linux, `where` on Windows); it shows
codes only, never what the machine printed.

### SSH keys

Majarra never asks for, tries or keeps a password, never opens your key file (it only hands its
path to `ssh -i`), and never turns host-key checking off.

1. On this PC, once: `ssh-keygen -t ed25519`
2. Put the public key (`id_ed25519.pub`) on the server in `~/.ssh/authorized_keys` (or `ssh-copy-id user@host`).
3. Connect once from a terminal, `ssh user@host`, and accept the server's key. Until then Check
   says the server's key is not known yet.
4. On the server, install each CLI and sign in to it (for example run `claude` and sign in).

Leave the key file empty to use your ssh agent or `~/.ssh/config`.

### How commands are built (security)

Everything is an argument list for a local spawn with no shell. A machine's fields are checked
against narrow patterns (no leading `-`, no shell syntax) in shared, in main and in the form. The
program starts as `sh -lc 'cd "$0" && exec "$@"' <folder> <program> <args…>`: the folder and
every argument travel as positional parameters, never inside the script. Only SSH needs a command
string, and there every part is single-quoted for a POSIX shell (tested against `sh` with quotes,
`$()`, backticks and newlines).

### Known limits of this first version

- Majarra's own tools (its browser, PC control, memory, the MCP bridge) stay on this PC; a CLI on
  another machine runs without them. A second-plan account's config folder is not passed there
  either: the machine's own sign-in is used.
- Cancel kills the local `wsl`, `ssh` or `docker` process; the CLI there ends when its input
  closes. Unverified on real WSL and Docker hosts.
- Codex keeps its thread ids per chat: moving a running Codex chat to another machine may start a
  new Codex thread there.
- Windows servers over SSH: Check and the terminal only; bots there need safe quoting for cmd.exe
  or PowerShell, left for later.

## God mode on a machine

When you turn God mode on you say where it holds: this PC, or one machine from the list. It covers the chat only while
that chat works there. What a step may do differs by place, because a server can be put back from a record and this PC
mostly cannot.

| Step | This PC | Linux server, WSL or container |
|---|---|---|
| Change files in the job folder | goes; deleting goes once a copy is kept | the same |
| Install a system package | goes | goes once the system is recorded |
| Start a service | waits for you | goes |
| Stop a service, add a scheduled task, open a port, change `/etc` | waits for you, except a setting of your own account | goes once the system is recorded |
| Delete logs, volumes, databases or repositories; restart; cut the connection | waits for you | waits for you |
| Turn off protection, read a vendor's sign-in, wipe a disk or a home folder | refused | refused |

A step that waits is in the report, and the bot goes on with the rest. The copies and the record of the system stay on
the machine, in `~/.majarra/god/<session>`, readable by that account only. Those older than 7 days are deleted the next
time you turn God mode on there. The record leaves out password hashes, sudoers and private keys. **Put back** in the report restores a copy, and keeps what came after it.

God mode is not offered on a Windows server over SSH: bots run no programs there. Some engines, such as Codex, may not
show Majarra every step; the warning screen says so.

The rules are tested with more than 4,000 cases, a red team list among them (`packages/core/test/policy/red-team.test.ts`). They
have not been run by a real model on a real server yet: `sudo`, `apt`, `systemctl` and the record of a live system still
need that.

## Majarra on your Linux server, from your phone

The server install (`apps/server/install/install-server.sh`) now also runs bots on Claude Code
and Codex when you sign in to them on the server yourself, and serves a small page for your
phone's browser: your chats, a chat's messages, and a box to send a message.

1. Install as before (`curl -fsSL …/install-server.sh | sudo bash`).
2. Sign in to the CLI as the service user, whose home is `/var/lib/majarra`, for example
   `sudo -u majarra -H claude` (or `codex login`). Install the CLI where the service finds it
   (a system-wide install on `PATH`; `/home` is hidden from the service).
3. Add a bot for the phone: `sudo majarra-server bot --name Coder --engine claude`
   (`--engine` takes `claude`, `codex` or a model API; `sudo majarra-server bots` lists them).
4. Pair the phone: `sudo majarra-server phone --host <the address your phone reaches>`. Open the
   address it prints on the phone, compare the certificate fingerprint it prints with the one the
   browser shows, accept, and type the one-time code (10 minutes, works once).

The phone makes its own Ed25519 key in the browser (not extractable, kept in IndexedDB) and signs
every request with it, like the desktop: pairing is the only unsigned call. The page loads only
its own script and style (strict CSP) and puts server text in with `textContent` only. The
phone's clock must be within a minute of the server's. **Unpair this phone** on the page removes
it from the server.

Server bots read files in `/var/lib/majarra/workspace` (Claude Code's Read, Glob, Grep). Editing
files and running commands wait for approvals from the phone, which come later.

**Later:** a native phone app, approvals and a terminal from the phone, routines and chats from
the desktop on the server's CLI bots, and running bots of the server on a machine of its own.
