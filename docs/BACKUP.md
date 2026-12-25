# Copies of your data, and going back to an older Majarra

Majarra keeps your chats, bots, routines and goals in one file, `majarra.db`. A new version can change
how that file is built. An older version cannot open it after that.

So before Majarra updates the file, it keeps a copy of it next to it. With that copy you can always go
back to the version you had.

## Where the files are

| System | Folder |
|---|---|
| Windows | `%APPDATA%\majarra` |
| Mac | `~/Library/Application Support/majarra` |
| Linux | `~/.config/majarra` |
| Your own server | `/var/lib/majarra` |

| File | What it is |
|---|---|
| `majarra.db` | Your data now |
| `majarra.db-wal`, `majarra.db-shm` | Part of `majarra.db` while Majarra is open. They always move together with it. |
| `majarra.before-update.v58.db` | The copy from before an update. The number says how the file was built then; it is not Majarra's version. Its date is when your data was last changed. |
| `majarra.before-update.v58.2.db` | A second copy with the same number, made because your data had changed since the first |
| `majarra.newer-<date>.db` | Data from a newer Majarra that was moved aside when you opened a copy. Majarra never deletes it. |

Majarra keeps the three newest copies, and removes none while an update has stopped part-way. It makes a
copy only before an update that changes the file, so these are not daily backups.

A copy holds your chats as they are, so anyone who can read the file can read them. Your keys and
sign-ins in it are locked to this computer.

**A chat you delete in Majarra stays in the copies made before that**, and in a `majarra.newer-<date>.db`,
until the file is gone. A copy goes when three newer ones were made, which can take many versions. To
remove the chat for good now, close Majarra and delete those files. After that you cannot go back with them.

## When Majarra asks

**"Majarra needs ... MB of free space to keep a copy of your data before it updates it."** Nothing was
changed. Choose **Quit**, free some space and open Majarra again. With **Update without a copy** you
cannot go back to the older version with your data.

**"Your data was last used by a newer Majarra."** You opened an older Majarra. Choose **Open the copy**
to use your data as it was before the update, or **Quit** and install the newer Majarra. When you open the
copy, all routines and goals in it are paused and God mode is off, so nothing runs twice. Turn on again what you
need. A goal asks you how to go on, also one that waited for an app to be connected.
Messages that waited to be sent stay in their chat until you send them.
Chats you had deleted before the update stay deleted. What you did in the newer Majarra stays in `majarra.newer-<date>.db`.

## Going back by hand

Versions from before this copy existed only say: "Majarra could not open its local database, so it cannot
run right now." If you see that after you installed an older version, do these steps. They rename files
and delete nothing.

**First, know this.** A Majarra that makes these copies also knows when it opens one, and pauses the
routines and goals in it. A version from before that does not. In it, routines that were on are on
again, and goals that were at work go on, so something can be done twice. To stop that, turn off the
internet before the last step, open Majarra, turn off the routines and stop the goals you do not want, and
then turn the internet on again. On your own server, use the command in that section instead.

When you later update from such a version, Majarra pauses the routines and goals once, because the data
came from a copy. Turn on again what you need.

If you see more than one copy, take the one with the newest date. If the older Majarra cannot open it
either, take the next one.

### Windows

1. Close Majarra. If its icon is near the clock, right-click it and choose **Quit**.
2. Press Windows+R, type `%APPDATA%\majarra` and press Enter.
3. In the menu of the folder window choose **View**, **Show**, **File name extensions**, so you see the whole names.
4. Rename `majarra.db` to `majarra.newer.db`. If there is a `majarra.db-wal`, rename it to
   `majarra.newer.db-wal`. If there is a `majarra.db-shm`, rename it to `majarra.newer.db-shm`.
5. Rename `majarra.before-update.v58.db` (your number may differ) to `majarra.db`.
6. Open the older Majarra.

If Windows says a file is in use, Majarra is still running. Close it in Task Manager and try again.

The same in PowerShell. Change the number in the last line to the one you have:

```powershell
cd $env:APPDATA\majarra
Rename-Item majarra.db majarra.newer.db
if (Test-Path majarra.db-wal) { Rename-Item majarra.db-wal majarra.newer.db-wal }
if (Test-Path majarra.db-shm) { Rename-Item majarra.db-shm majarra.newer.db-shm }
Rename-Item majarra.before-update.v58.db majarra.db
```

### Mac

1. Quit Majarra (Command+Q).
2. Open Terminal and run these lines. Change the number in the last one to the one that `ls` shows:

```sh
cd ~/"Library/Application Support/majarra"
ls -l majarra*
mv -n majarra.db majarra.newer.db
[ -e majarra.db-wal ] && mv -n majarra.db-wal majarra.newer.db-wal
[ -e majarra.db-shm ] && mv -n majarra.db-shm majarra.newer.db-shm
mv -n majarra.before-update.v58.db majarra.db
```

3. Open the older Majarra.

### Linux

1. Quit Majarra, also from its tray icon.
2. Run these lines in a terminal. Change the number in the last one to the one that `ls` shows:

```sh
cd "${XDG_CONFIG_HOME:-$HOME/.config}/majarra"
ls -l majarra*
mv -n majarra.db majarra.newer.db
[ -e majarra.db-wal ] && mv -n majarra.db-wal majarra.newer.db-wal
[ -e majarra.db-shm ] && mv -n majarra.db-shm majarra.newer.db-shm
mv -n majarra.before-update.v58.db majarra.db
```

3. Open the older Majarra.

### Your own server

Do this before you install the older version, because its installer opens the data. Change the number to
the one that `ls` shows:

```sh
sudo systemctl stop majarra-server
sudo ls -l /var/lib/majarra
sudo sh -c 'cd /var/lib/majarra && mv -n majarra.db majarra.newer.db
[ -e majarra.db-wal ] && mv -n majarra.db-wal majarra.newer.db-wal
[ -e majarra.db-shm ] && mv -n majarra.db-shm majarra.newer.db-shm
mv -n majarra.before-update.v58.db majarra.db'
```

Then turn off the routines in the copy. A version from before these copies does not do that itself and
would start them at once:

```sh
sudo runuser -u majarra -- /opt/majarra/node/bin/node -e "new (require('node:sqlite').DatabaseSync)('/var/lib/majarra/majarra.db').exec('UPDATE routine SET enabled = 0')"
```

Now run the installer again with `--version` and the older release's tag. To let a routine go on, remove it
from the server in Majarra on your PC, under **Your own server**, and copy it there again.

When the server has no room for the copy it stops, and its log (`journalctl -u majarra-server`) says how
much space it needs. Free some space and run `sudo systemctl restart majarra-server`.

## Going forward again

To return to the newer data, install the newer Majarra, close it, rename `majarra.db` to another name such
as `majarra.older.db`, and rename `majarra.newer.db` (or `majarra.newer-<date>.db`) to `majarra.db`, each
with its `-wal` and `-shm` files if they are there. The two files are separate: chats from one do not show
up in the other.
