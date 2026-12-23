---
"akanjs": patch
"@akanjs/cli": patch
---

Signal tests no longer touch the data folder of your running dev server, or of each other. Only the database was a test's
own: whatever an app keeps beside it, in the folder `AKAN_SQLITE_DIR` names or in `local/apps/<app>`, was one folder for
every `akan test` process, the dev server and your local data, so a test that emptied it emptied it for all.

Each test file now runs with `AKAN_SQLITE_DIR` and `AKAN_RUNTIME_DIR` naming a new folder that goes when the file is
done, over what the shell says. A second server a test starts with `TestServer` in a process of its own gets another
one, unless the test passes it a folder. The "another server is listening on it" warnings of a parallel run are gone.

A test that read files a dev server had left in `local/apps/<app>` no longer finds them: write them in the test.
