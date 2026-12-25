# Library

- Source: /references/cli/library
- Mirror: /llms/pages/references/cli/library.md
- Section: references
- Category: CLI Reference
- Priority: P0

## Headings

- Library CLI (#library-cli)

## Content

### Library CLI

Six commands that create, install, update, sync, check and remove the shared libraries in `libs/`. Use a library for domain, utility, UI or platform code that several apps import.

Words Used on This Page

Term

- library: A folder under `libs/` holding code several apps share: domain modules, UI or utilities.

- template: A ready-made library from Akan.js, such as `shared` or `util`, that `install-library` copies in.

- akan.source: The stamp `install-library` puts in the library's `package.json`: origin, commit or version, hash.

- drift: An installed library whose files no longer match the hash in its stamp.

What Each Command Touches

Command

Root `package.json`

Git history

- Add a library

  - create-library: Start a new library you fill in yourself.

  - install-library: Copy in a template such as `shared` or `util`.

- Keep it current

  - sync-library: Refresh the generated files after you change the library.

  - update-library: Merge a newer release in and keep your edits.

  - library-status: Check whether installed libraries changed after the install.

- Remove

  - remove-library: Delete the whole library folder.

Changed

Untouched

Common Rules

**Name the library, or pick it from a list.** `remove-library`, `sync-library` and `update-library` list the libraries in `libs/` when the name is missing or unknown; `create-library` and `install-library` ask you to type one when it is left out.

**`akan sync <lib>` is the same step as `sync-library`.** `create-library` runs it for you, and `akan lint <lib>` runs it before linting.

**Only an installed library has a stamp.** A library made with `create-library` shows as `unstamped` in `library-status`.

**Commit the library before you remove it.** `remove-library` deletes the folder without asking, uncommitted edits included.

Related Pages

create-workspace

`--libs true` installs `util` and `shared` while it creates the workspace.

akan sync

Takes an app or a library; for a library it runs `sync-library`.

create-module

Add a module to a library: `akan create-module story <lib>`.

Workspace Structure

Where `libs/` sits next to `apps/` and `pkgs/`.

`akan create-library <lib-name>`

Create a new shared library in `libs/<lib-name>/` for code several apps reuse. It starts with the standard folders and one empty service module, then runs `sync-library`.

- lib-name (String, required): Library name. It is lowercased and spaces are removed; asked for if left out.

- what it creates: Config files, plus the `env/`, `lib/`, `common/`, `srvkit/`, `webkit/` and `ui/` folders.

- sample module: `lib/_<lib-name>/` is an empty service module: dictionary, service, signal and store.

- one word: Letters and digits only, since each app that uses it declares a variable of that name; `my-lib` is refused.

- existing folder: Refused when `libs/<lib-name>` already holds files, or an app or package has the name.

- importing: Apps import it as `@libs/<lib-name>/client` or `@libs/<lib-name>/server`; no config to add.

**create-library**

```bash
akan create-library payment
akan create-library
```

`akan remove-library [lib]`

Remove a library from the workspace by deleting its whole `libs/<lib>/` folder, without asking. Use it when no app should import the library, sync it or depend on it anymore.

- lib (String): A library in `libs/`, such as `util`. Leave it out, or mistype it, to pick one from a list.

- what stays: Apps' `@libs/<lib>` imports stay, and so do the packages merged into the root `package.json`.

- afterwards: Delete those imports, then run `akan sync <app>` for each app that used the library.

**remove-library**

```bash
akan remove-library util
akan remove-library
```

`akan sync-library [lib]`

Regenerate one library's generated files and refresh its dependency list. Run it after you add or rename files, change packages, or edit the library's config.

- lib (String): A library in `libs/`, such as `util`. Leave it out, or mistype it, to pick one from a list.

- generated files: `client.ts`, `server.ts`, every `index.ts`, the `lib/` barrels and `akan.lib.json`; never edit them.

- packages: Each package the library imports is written into its `package.json` at the root version.

- used libraries: The libraries it imports get their generated files refreshed too.

**sync-library**

```bash
akan sync-library util
akan sync-library
```

`akan install-library <lib-name> [--overwrite]`

Install a ready-made library template such as `shared` or `util` into `libs/<lib-name>/`. Run again, it replaces a copy nobody edited and refuses an edited one: `update-library` is what keeps edits.

- lib-name (String, required): Template name, such as `shared` or `util`; asked for if left out.

- --overwrite (Boolean, default false): Replaces an edited copy too. Its edits stay in git history alone; uncommitted ones are still refused.

- source: The installed `akanjs` package when it ships the library; otherwise its version's tag in the Akan.js repository.

- what it replaces: Every file but `env/` and what git ignores. A file the release no longer has is removed and named.

- testing env: `env/env.server.testing.ts` is copied from `env.server.example.ts` only when it is missing.

- stamp: Writes the `akan.source` stamp that `library-status` compares against.

- packages: Adds the packages the root `package.json` lacks, keeps the versions it has, and runs `bun install`.

- git commits: Commits `libs/<lib-name>`, then `package.json` and `bun.lock`. Your other changes stay as they are.

- no commit: With no git name and email, or edits of yours in `package.json`, it says what is left to commit.

- shared: `shared` imports `util`, so install `util` first, as `create-workspace --libs true` does.

**install-library**

```bash
akan install-library
akan install-library util
akan install-library shared --overwrite
```

`akan update-library [lib] [--to <version>] [--from <version>]`

Bring a newer release into your copy and keep your edits. Where both changed the same lines, git marks the conflict.

- lib (String): A library in `libs/`, such as `util`. Leave it out, or mistype it, to pick one from a list.

- --to (String, default installed akanjs): Release to bring in. An older one than the copy's has to be named here.

- --from (String): Release the copy is of. Needed only when it has no stamp.

- before you run it: Commit your changes to the library; it refuses while some are in no commit.

- result: Staged and not committed. Run `akan verify <lib>`, look it over with `git diff --staged`, then commit.

- conflicts: Listed by file with exit code 1. Resolve them as in any merge, then commit.

- take it back: `git restore --staged --worktree libs/<lib>`, before you commit.

- env/: Stays yours. A file the release changed there is named, as it may hold a new key.

- subspace: Refused: a subspace gets its libraries by the push of the workspace it belongs to, so update it there.

**update-library**

```bash
akan update-library shared
akan update-library util --to 4.0.1
akan update-library shared --from 4.0.0
```

`akan library-status [--format <text|json>]`

Report whether each library still matches the source it was installed from. It checks every library in `libs/` and marks each one `clean`, `drifted` or `unstamped`.

- --format (String, default text, text | json · -f): `text` is a list for a person to read; `json` is an array with each library's stamp and hash.

- clean: The library's files hash to the value in its `akan.source` stamp. `akan verify` then reports only errors in it.

- drifted: A file changed since the library was installed. The package versions `akan sync` writes do not count.

- behind: The copy is of an older release than the installed `akanjs`; `update-library` brings it up.

- unstamped: There is no stamp, as with a library made by `create-library`.

- compared files: Every file in `libs/<lib>/`, committed or not, except gitignored files, `env/` and `akan.baseline.json`.

- akan.source: Holds `origin`, `sha` (commit or package version), `version`, `hash` and `syncedAt`.

- exit code: It only reports: the command succeeds even when a library drifted.

**library-status**

```bash
akan library-status
akan library-status --format json
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use commands from the workspace root unless a page explicitly says otherwise.

