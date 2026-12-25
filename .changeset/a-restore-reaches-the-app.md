---
"akanjs": patch
---

`bun main.js ops restore` refuses where the app runs in `cluster` mode. It used to write a SQLite file the app never reads, print `restored main`, and exit with 0 while the data in Postgres stayed as it was. Naming the file with `--db` still works there. A build that carries several database modes now needs `AKAN_DATABASE_MODE` for a restore too, as its server does: without it, or with a misspelt one, the command said `restored main` beside a Postgres app. `ops snapshot` in that mode says at once that it cannot work, where it asked for a key first.
