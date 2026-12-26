---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan update` names the libraries that are of an older release in the order to update them, one behind those it imports:
`util`, then `shared`. It named them the other way round, and `libs/shared` alone brought up fails its typecheck. The line
gives the whole way now: commit your work, the updates, `akan verify`. `akan update-library` names a library that is still
to come as well.

`akan verify` no longer reports what the release wrote after `akan update-library`: a comment of the release, and a warning
of lint or of the server-rendering check in a file of it you did not edit. Until the update was committed it listed 250
warnings from 4.0.1-rc.13 and 902 from 4.0.0, none of them the owner's. Errors, and what a build says of an app's pages, are
reported as before. This holds in the checkout that ran the update.

Where git ignores `akan.baseline.json`, as in a workspace of an older CLI, `akan verify` and `akan sync <app>` name the line
for `.gitignore`, once for all apps and libraries. Only a sync of the library itself did. `akan verify` gives it as the
warning `akan.file.ignored`, which also names a module, a page or another source file that git ignores.

API-compatible: nothing was removed.
