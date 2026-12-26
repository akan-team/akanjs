---
"akanjs": patch
"@akanjs/devkit": patch
---

`bun main.js ops restore` says where the backup is from: `from myapp, main, build 3379dc141a3c (akanjs 4.0.2), made
2026-12-25 08:55 UTC`. A backup of another app or environment is still restored, and the line then names this app too.

It refuses a backup of a newer release. After a release is taken back, the newest backup may hold rows its migrations
have reshaped. The older release read those as empty and the command said nothing. It now names the newest such
migration, when it ran and by which build, and leaves the database as it is. `--allow-newer` restores it all the same;
`ops migrate rollback <id>`, newest first, then undoes the migrations without their scripts.

Newer means that the migration ran after this release was built. One that ran earlier and has no script here is named
after the restore and refuses nothing, since scripts are deleted once every environment has applied them.
