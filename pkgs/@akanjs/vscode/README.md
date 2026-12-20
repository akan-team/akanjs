# Akan.js for VS Code and Cursor

Akan.js builds many names from one source key: the slice key `inPublic` on `memo` becomes `fetch.initMemoInPublic`,
`memoListInPublic` and `st.do.refreshMemoInPublic`; a field `name` becomes `st.do.setNameOnMemo`; a query key `byName`
becomes `listByName` and `queryByName`. TypeScript keeps no declaration for such names, so go-to-definition finds
nothing. This extension adds the missing answers next to TypeScript's own (the bundled TypeScript or `tsgo`).

- **Go to definition** on a derived name opens the slice key, Filter query key, constant field, store state key,
  socket endpoint key or model class behind it. `srv.memo`, `sig.memo`, `db.memo` and `this.memoService` also open
  `MemoService`, `MemoSlice` and `MemoModel` instead of only the generated barrel.
- **Hover** names the source (`slice inPublic · guards: Public · live`) with a link to it.
- **Find references** on a source key lists every derived use.
- **CodeLens** above each slice, query, field, store state and socket endpoint shows how many places use it.

- **Rename** (F2) on a slice key or Filter query key renames it together with every name derived from it. F2
  anywhere else, a constant field included, stays TypeScript's rename.
- **Akan: Verify this app or library** saves open files and runs `akan verify` on the app or library of the
  active file, or on what git reports as changed, and lists what failed in Problems. Editing a file clears its entries.
- **Akan: Run a workflow…** (also **Create a module…** and **Add a field…**) asks for the workflow's inputs, shows
  the files its plan would change, and applies it once you confirm. The app and module start from the active file.
- **Akan: Open Akan Studio** opens the running `akan start`'s ERD beside the editor, or the active module's path
  from component to model. Clicking a name opens its source in the editor.
- **Akan: Open the Change Map** opens Studio on what changed since HEAD forked from the default branch, uncommitted
  work included, with each model, signal, method and component marked added, removed or changed.
- **Akan: Open the module side by side** opens the active file's module, or one you pick, as a grid of its
  constant, dictionary, document, service, signal and store files. Studio's **Open module** button does the same for
  a node.
- **Studio's workflow buttons:** clicking a model, slice key or query in the Studio panel lists the workflows
  it can start (Add field, Add slice, Rename slice key, and so on). A button runs the workflow with its app and module
  already filled in, names them in the confirm, then reloads Studio once it applies.
  These commands run the workspace's akan CLI, so they need a trusted workspace.

The index is built from syntax alone, so it never waits for the type checker. In a trusted workspace the extension
uses the workspace's own `@akanjs/language` when one is installed, so its rules match the framework version.

## Formatting and lint

In a workspace whose root `bunfig.toml` holds a `[fmt]` table, the extension is a document formatter for TypeScript,
TSX, JSON and JSONC. **Format Document** and format on save run the document through `bun fmt` with the table's
settings; a file the table's `ignorePatterns` or `.gitignore` skips is left as written. Make it the default formatter
in `.vscode/settings.json`:

```json
{
  "editor.defaultFormatter": "akanjs.akan",
  "editor.formatOnSave": true
}
```

A user setting that names another formatter for one language, such as `"[typescript]"`, wins over this one. Name the
languages in the workspace too:
`"[typescript][typescriptreact][json][jsonc]": { "editor.defaultFormatter": "akanjs.akan" }`.

In a workspace with an `oxlint.config.ts` at its root, the `bun lint` findings of a TypeScript file appear in Problems
when it is opened or saved. Each carries its rule id, such as `akan/no-web-storage`, the id an
`// eslint-disable-next-line <id> -- <reason>` comment takes. The editor runs the rules that need no type
information; `akan verify` runs the rest.

- **Bun 1.5.0 or later.** The extension looks in the workspace's `node_modules/.bin`, `$BUN_INSTALL/bin`,
  `~/.bun/bin` and then the `PATH`, and takes the first Bun new enough. `akan.bunPath` names one instead. When there
  is none it says so once, and formats and lints nothing.
- **Trusted workspaces only.** `bun fmt` loads the workspace's Tailwind plugins and `bun lint` runs its
  `oxlint.config.ts`.
- **Env files are never read.** A file under `env/` named `env.server.*.ts` or `env.client.*.ts` is not formatted,
  linted or quoted.
- `akan.format.enabled` and `akan.lint.enabled` turn each one off.
