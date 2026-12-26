---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

An app can name one time zone for all its dates: `i18n: { timeZone: "Asia/Seoul" }` in `akan.config.ts`. The server and every browser then write the same text for `dayjs(at).format()`, so a date in a client component is no hydration error any more, and the start of a day, a text without a zone, `<Time>` and the date fields all keep that one clock, also on the days it moves.

`cron` and the hours of `AKAN_BACKUP_SCHEDULE` follow it too, and so does the image `akan build` describes, which is on Asia/Seoul without it: an app outside Korea looks at its cron jobs before it sets the option. A job, a `<Time>` or a `group` that names a zone keeps its own. If the host sets another `TZ`, the app's zone wins and the server says so once. A browser's own `new Date()` and `Intl` stay in the visitor's zone.

An app that leaves it out runs and ships as before; one that sets it loads about 1 KB more.

API-compatible: `AkanI18nConfig` gains the optional `timeZone`.
