---
"akanjs": patch
---

`bun main.js ops restore` refuses where the app runs in `cluster` mode. It used to write a SQLite file the app never reads, print `restored main`, and exit with 0 while the data in Postgres stayed as it was. Naming the file with `--db` still works there. `ops snapshot` in that mode says at once that it cannot work, where it asked for a key first.
