---
"@akanjs/devkit": patch
"akanjs": patch
---

`akan start` names the migrations its database has not been through, with the `akan migrate <app> apply` command that runs them. After a `git pull` that renamed a field, a colleague's pages showed the older rows empty, and what they typed in was written over when the migration ran later. The line comes once per start, and again when a pull brings another migration. It leaves out a migration that was there before the first row was stored, so a fresh clone starts without a word.
