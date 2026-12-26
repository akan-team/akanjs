---
"@akanjs/native": patch
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A desktop app that carries its server can migrate the data on its user's computer (#1423). Before, no migration of
`script/migration` ever ran there, so new code had to read every older shape for good. With
`native.desktop.server.migrate: true` the server applies what that computer has not run before it answers, oldest first
and with each param at its default. `{ from: "<id>" }` records the older ones as applied and leaves them out, for an app
users have already.

The database is copied before the first of them, and an update that is rolled back puts the copy back before the older
version is in place, so that version never opens rows a newer one wrote. However often the new version was started before
it was taken back, the copy is the one from before its first start. What was saved meanwhile stays beside it as
`<database>.pre-rollback`, until the next rollback replaces it or a later version that migrates is kept. A migration that
fails, or whose verify finds a problem, undoes its transaction and keeps the server from starting; the copy from before the
first failure stays beside the database as `<database>.pre-failed-migration` until a start applies them all. A server the
last run left behind and a new one take turns, so neither copies a database the other has migrated in part. A new
installation starts with every migration recorded as applied. An app without the setting starts, updates and rolls back as
before.

API-compatible: `native.desktop.server` gains the optional `migrate`, `Migrations` gains `beforeServing`,
`MigrationRunner` gains `pending`, `baseline` and the optional `strict` of `apply`, and the `ctx.server` a desktop
plugin is handed gains `session`, `resume` and `takeBack`.
