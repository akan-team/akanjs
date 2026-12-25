---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A create command never writes over what is there. `create-module`, `create-service`, `create-scalar`,
`create-application`, `create-library`, `create-crud-page`, `create-package`, `create-view`, `create-unit` and
`create-template` used to replace the files of a module, a page or an app, the git-ignored `env/` files among them. They
are refused now before a file is written, and name what they found. `akan workflow plan` and the MCP tools say the same in
the plan, so applying a plan twice changes nothing. `create-scalar` on a scalar that lacks a file no longer adds that file.

An app or library may not be called like a folder inside one (`page`, `lib`, `common` ...) or `local` or `dist`, where its
files went to the wrong place or no command found it again, nor like another app, library or package of the workspace. A
module may not be called `view`, `unit`, `template`, `util`, `zone`, `dict`, `option`, `slice` or `constructor`, among
others whose code did not compile; `card`, `link`, `load` and `model` work now. Nothing you already have is renamed.

`akan install-library` commits `libs/<name>`, `package.json` and `bun.lock` and leaves your other changes alone. It
refuses a library with edits that are in no commit, names the libraries there are for an unknown one, and where git has no
name and email it installs, commits nothing and says so.

A workspace created with only Node and npm can commit, and its agents can start the Akan MCP server: both look in
`node_modules/.bin` first. In a workspace you have, `akan mcp-install all --mode apply --force` rewrites the MCP entries
(name the mode you use), and `akan repair lint` mends the commit hook when `package.json` lists `bun`.

The devcontainer installs the editor extensions and applies its settings: they stand under `customizations.vscode`.
`akan repair lint` moves them in a workspace you have.

In a new workspace a module or page called `build`, `local`, `dump` or `dist` reaches git and the linter, and git ignores
`.env.local` and `.env.production`. Your own `.gitignore` is not changed: `akan sync` names each module, page or component
git ignores, with the line that brings it back, and the lines `.env.*` and `!.env.example` are worth adding by hand. If you
take over the new template instead, look at `git status` before you commit: a folder with one of the four names below the
root of an app, library or package is no longer hidden.

When `akan create-workspace` stops halfway, the same command goes on from there, with another `--registry` too. A
connection error names the registry.

The sample app passes `akan quality scan`, and its long comments and unused helpers are gone.
