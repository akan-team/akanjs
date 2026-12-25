---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan subspace push` no longer undoes a customer's commits. It is refused, with the commits and files named, while the
subspace holds a change this checkout never had: not pulled, pulled and thrown away, pulled by a colleague whose
workspace commit is missing here, or folded into a rewritten branch. A first push into a repository that already holds
the same files is refused too. `--overwrite <commit>` puts the workspace's version in their place, and takes only the
subspace's newest commit, so nothing that arrived since is dropped unseen.

Once the customer has committed, a push needs the workspace's history back to the last push. A shallow checkout that
lacks it is refused and told how to get it: `git fetch --unshallow`, or `fetch-depth: 0` for `actions/checkout`.

`akan subspace pull` brings pictures, renames, deletions and file names in any script, applies each commit once, and
applies the rest when some files conflict; it exits 1 while there is a conflict to settle, and names the files it leaves
alone. `akan subspace diff` shows the content of such files as well.

A push no longer uses the system's `tar`. On Windows it keeps file names outside ASCII, which arrived garbled, the line
ends of a file stored with CRLF, and the executable bit. A file with git's `export-subst` attribute ships as it is stored.

In the full-screen view of `akan start`, `r` no longer makes the session lose the app, and "errors only" shows the errors
the app itself logs. An interrupted `akan preview` stops the dev server it started. `akan start` says when another server
answers `localhost` on its port. When the gateway ends a share, `akan tunnel` says why and exits with 1, and
`akan start --share` takes the URL out of the title.
