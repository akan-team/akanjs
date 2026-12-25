# Backup

- Source: /cheatsheet/dev/backup
- Mirror: /llms/pages/cheatsheet/dev/backup.md
- Section: cheatsheet
- Category: Development
- Priority: P2

## Headings

- Back Up And Restore (#overview)
- Make A Key Once (#key)
- Take A Backup (#snapshot)
- Restore It (#restore)
- The Drill (#drill)

## Content

Backup

Copy the whole public key.

Today's `age` makes one of about 2,000 characters, older versions one of about 60. A snapshot takes either and refuses one that is cut off.

The server gets the public half only.

Whoever takes the machine cannot read its backups. Lose `backup-key.txt` and neither can you.

Without a key the command refuses.

`--allow-plaintext` writes an unencrypted copy instead, for a disk that is encrypted itself.

Never copy the `.db` file of a running server.

Its newest rows are still in the `-wal` file beside it. A snapshot is one consistent moment, and says `integrity: ok` when it is sound.

Database first, uploads second.

A file that arrives in between is then one too many. The other way round, a row would name a file you do not have.

No uploads yet?

Then there is no `local/` folder, and `cp` says so. The snapshot is whole without it; leave the `cp` out of the restore too.

Take it off the machine.

A snapshot starts out on the disk of the database it copies. Old ones stay there until you delete them.

Nothing runs this for you.

Put the lines in a script that opens with `set -e`, let the host's own scheduler call it every night, and run it before a deploy that migrates data. What you can lose is what was written since the last one. An id is used once, so a second snapshot on one day needs another.

Snapshots are for SQLite.

They work in the `single` and `multiple` modes. With `multiple`, put the name `docker ps` shows for any one container in place of `myapp`, and stop them all before a restore. A `cluster` app lives in Postgres: use `pg_dump` or your provider's backups.

Read the line it prints.

`restored main → …/myapp-main.db (previous kept at …)` says the app's own database was replaced. Without the bracket there was none at that path. That is right in a new folder. Anywhere else the app still has its old data: look for another folder, volume, `AKAN_PUBLIC_ENV` or `AKAN_SQLITE_DIR`.

Stop the server first.

The command refuses while an app answers on `PORT`, so give it the `PORT` your server uses. From another container it cannot see the server at all.

The old database is kept.

It stays beside the new one as `<db>.pre-restore-<time>`, and the command names every file it moved. Delete them once you are sure. A restore that was cut short can simply be run again.

The queue stays as it is.

Without `--include-solid` a restore leaves today's jobs waiting, and one may name a row that is gone.

`ops restore: …` is a refusal.

Every file is checked before the database is replaced, so the app keeps what it had. `EACCES` from the container means uid 1000 may not read the backup or the key: `sudo chown -R 1000 backup backup-key.txt`.

Look at something real.

Open `http://localhost:8383` in Chrome, which keeps the session cookie on plain `localhost`. Sign in with an account you know and look at an uploaded file: that proves the rows, the files and the key at once.

A copy does what the original does.

`AKAN_PREVIEW=1` stops the mail, texts and push of `libs/util`, and `AKAN_REPLICA=1,0,0` leaves out jobs pinned to `batch`. Other jobs run, so give the drill no real keys.

Every secret needs a value.

The server names any that is missing, and a made-up one will do here.

Delete the `drill` folder afterwards.

Its database is not encrypted, and the next drill starts from an empty folder. Close the terminal too, since the `export` line holds for whatever starts there next.

Back Up And Restore

A backup of an app is two things taken together: a snapshot of the database and a copy of the uploads. Nothing makes them by itself. When they run, where they go and whether they work is yours to arrange, and this page is the shortest way to all three.

Data

Where

How to save it

- Database — sqlite/<app>-<env>.db — `bun main.js ops snapshot`, while the server runs.

- Uploads — local/ — Copy the folder. A snapshot does not hold it. In object storage, use the bucket's own copies.

- Cache and queue — sqlite/<app>-<env>_solid.db — `--include-solid`, only when jobs still waiting in the queue have to survive.

- Secrets — JWT_SECRET, … — Your secret store. The backup key goes there too, never beside the backups.

The commands run in the folder that holds `main.js`: `/workspace` in the image, or wherever you copied `dist/apps/myapp`.

Make A Key Once

A snapshot leaves the machine, so it is encrypted for a key of yours. Make one on your own computer with `age` (`brew install age`, `apt install age`):

Give the server that public key as `AKAN_BACKUP_RECIPIENT`, and put the file away.

Take A Backup

The server may go on running. Start in the folder that holds `myapp`; the backup lands beside it. The snapshot comes first, then the uploads:

The same from a container called myapp:

Restore It

Bring the key back beside `backup/`. On the same machine or a new one, `myapp` is the folder that holds the build:

With Docker, stop `myapp` and do the same in a passing container. `--volumes-from myapp` gives it the app's own volumes, whatever Compose or you named them. On a new machine there is no `myapp` yet, so start it once first:

The Drill

A backup nobody has restored is a guess. Once after you set it up, and now and then after that, bring it to life beside the real server, which never notices. In the folder that holds `myapp`, copy the build into a folder of its own and start it on another port:

With Docker, a container without volumes does it, and its copy is gone once you press Ctrl+C. Either way the restore names no previous database here; one that does has reached the real one.

Related pages

Docker

The image, its two volumes and the folder that runs without Docker.

Move Data Between Modes

`db-export` and `db-import`, for moving to another database rather than keeping a copy.

Migration

The change a backup is most often taken before.

## Code Examples

### Terminal

```bash
age-keygen -o backup-key.txt
# Public key: age1pq1…
```

### Terminal

```bash
cd myapp
export AKAN_BACKUP_RECIPIENT=age1…
id=$(date +%Y-%m-%d)

bun main.js ops snapshot --id "$id"
mkdir -p ../backup
cp -R "sqlite/snapshots/$id" ../backup/
cp -R local "../backup/$id/local"
```

### Terminal

```bash
id=$(date +%Y-%m-%d)

docker exec -e AKAN_BACKUP_RECIPIENT=age1… myapp bun main.js ops snapshot --id "$id"
mkdir -p backup
docker cp "myapp:/workspace/sqlite/snapshots/$id" backup/
docker cp myapp:/workspace/local "backup/$id/local"
```

### Terminal

```bash
cd myapp

PORT=8282 bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt &&
  cp -R ../backup/2026-12-25/local .
```

### Terminal

```bash
docker stop myapp

docker run --rm --volumes-from myapp \
  -v "$PWD/backup:/backup:ro" -v "$PWD/backup-key.txt:/backup-key.txt:ro" \
  registry.mydomain.com/myorg/myapp:latest \
  sh -c 'bun main.js ops restore /backup/2026-12-25/manifest.json --identity /backup-key.txt &&
    cp -R /backup/2026-12-25/local /workspace/'

docker start myapp
```

### Terminal

```bash
mkdir drill && cd drill
tar -C ../myapp --exclude ./sqlite --exclude ./local --exclude ./runtime -cf - . | tar -xf -

export PORT=8383 AKAN_PREVIEW=1 AKAN_REPLICA=1,0,0 JWT_SECRET=drill
bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt &&
  cp -R ../backup/2026-12-25/local . &&
  bun main.js
```

### Terminal

```bash
docker run --rm -it -p 8383:8282 \
  -e AKAN_PREVIEW=1 -e AKAN_REPLICA=1,0,0 -e JWT_SECRET=drill \
  -v "$PWD/backup:/backup:ro" -v "$PWD/backup-key.txt:/backup-key.txt:ro" \
  registry.mydomain.com/myorg/myapp:latest \
  sh -c 'bun main.js ops restore /backup/2026-12-25/manifest.json --identity /backup-key.txt &&
    cp -R /backup/2026-12-25/local /workspace/ && bun main.js'
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

