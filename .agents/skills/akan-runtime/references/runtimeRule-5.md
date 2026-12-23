<!-- akan:generated -->

## Shipped Assets — `assets` In `akan.config.ts`

`akan build` copies the whole `public/` tree into `dist`, lib assets dereferenced, and that copy is the image.
**`assets: { pruneFonts, keepFonts }`** trims the fonts out of it that nothing reads. **Source trees are never
touched** — an app's and a lib's own `public/` keep every file, because one shared font folder is picked over
differently by every app that mounts it and by other repos.

**`assets: { webOnly }`** names files and folders of `public/`, by name or glob, that the web serves and no phone or
desktop app carries: an installer to download, a press kit. A page inside the app cannot load them by path, so it
links to the server's address. A file no browser may fetch belongs in `private/`, which is neither served nor carried. Like
`keepFonts`, it is written in the `akan.config.ts` that owns the files, against that lib's or app's own `public/`, and a
native build warns of a name that matches nothing.

```ts
const config: LibConfig = { assets: { keepFonts: ["fonts/Assistant-*.woff2"] } }; // libs/<lib>/akan.config.ts
const config: AppConfig = { assets: { pruneFonts: false } }; // emergency valve, not the normal escape hatch
```

- **A font with `optimize` on is a build input, not a runtime asset.** `FontOptimizer` subsets it into
  `.akan/artifact/fonts` and the emitted CSS points at `/_akan/fonts/*`, which `WebRouter` serves from the
  artifact — so the source in `public/` is never opened again. That is the bulk of what this drops, and it
  applies to the fonts the app *does* use, not only the ones it does not.
- **A face whose `weight` is a range (`"400 700"`) has its variable font's `wght` axis cut to that range**, and
  `split: "auto"` serves Latin and the letters of the app's own source in a first, preloaded file and the rest of
  `subsets` (`["latin", "ks-x-1001"]` for Korean) in a second one a browser fetches when a page shows one of its letters. Never write `unicode-range` in
  `declarations` for either.
- **The keep-set is derived per app, per build; there is no list of fonts to drop.** An exclude list would rot
  the moment another app or repo started using one of them, and nobody would know to update it. A font survives
  because ① its font declares `optimize: false`, so `FontCss.getRuntimeCss` emits the raw src; ② something
  references its filename — anything under `public/`, the compiled stylesheet, a client/server bundle, the CSR
  shell; or ③ a `keepFonts` glob names it.
- **`keepFonts` belongs to the `akan.config.ts` that owns the font**, written against that lib's or app's own
  `public/` (`"fonts/X.woff2"`, resolved to `libs/<lib>/fonts/X.woff2`). A lib shared across repos carries the
  reason its own CSS needs a font, instead of every mounting app rediscovering it in production.
- **A reference from a build bundle is ignored for an already-subset font.** Every route file's `fonts`
  declaration is inlined into the pages bundle, the client chunks and the CSR shell, so a declared source is in
  all three whether or not anything loads it. `public/` and the compiled CSS are read as authoritative.
- **A generated manifest that lists every public asset keeps every font it names** — a service-worker precache
  file is the usual one. That is a real reference, not a false positive, so the build reports it at `info`:
  read the `[font-prune] kept …` line before concluding the prune does nothing.
- Matching is by filename, including the percent-encoded spelling, so a `url()` survives however it is written.
- The phase is `assets`, between `csr` and `compress`. An api-only build (`web: false`) copies no `public/` and
  the phase finds nothing to do.

## The Build Pipeline — `pipeline` In `akan.config.ts`

Akan Cloud builds and deploys each app as `build` → `docker` → `deploy`, and `ota` and `desktop-ota` after them when asked. **An app's own stages go in
`apps/<app>/akan.config.ts` under `pipeline`; stages around every app go in the workspace root's
`akan.config.ts`**, typed `WorkspaceConfig`, under its own `pipeline` (`before`, `after`, `post`, `env`, `timeout`). Both are `import type`
objects (or `(ctx) => …`), and `akan pipeline dry-run | validate | plan` turns them into the plan Akan Cloud runs —
locally, running nothing.

```ts
const config: AppConfig = {
  pipeline: { stages: [{ use: "build" }, { name: "Test", sh: "bun run akan test web" }, { use: "docker" }, { use: "deploy" }] },
};
const config: WorkspaceConfig = {
  pipeline: { post: { failure: [{ name: "Notify", sh: "./scripts/notify.sh", secrets: ["DISCORD_WEBHOOK"] }] } },
};
```

- **A declared list is the whole pipeline.** Without `pipeline` an app runs the three actions; with it, write them
  — a list without `{ use: "deploy" }` never deploys. Each action appears at most once, in that order, and
  `docker` needs a `build` before it (the image is made from that build).
- **`{ use: "ota" }` ships the native web bundle over the air**, after `deploy` so its API is already up.
  It is opt-in, makes its own CSR build, and packs every native target with `native.updates` for iOS
  and Android — `targets` and `platforms` narrow it, and a target without `updates` is a plan error. Akan Cloud
  signs and publishes the packs; the plan never holds a key.
- **`{ use: "desktop-ota", platforms: [{ os: "macos", arch: "arm64" }] }` packs a desktop app's update** after `ota`,
  whatever `ota` does: one `akan pack-update --platform desktop` per target and entry, each on a host of that OS.
  `platforms` has no default; the executor signs and publishes as for `ota`.
- **A stage runs after the action before it.** Stages between two actions share a phase across apps, and a phase
  waits for every stage of the one before; `deploy` runs the apps one at a time in `after` order.
- **App stages stand on their own.** Never rely on what a root `before` stage left on disk: the root config never
  travels to a subspace, so an app built there runs its own stages only. Keep the files an app stage needs inside
  the app or its libs.
- **Secrets are named and write-only.** `akan upload-secret <NAME>` stores one per project (`--branch` for a
  branch-only value); a step lists it in `secrets` and reads `$NAME`. Anyone who can push to the repo can make a
  step print it — the GitHub Actions model — so push access is secret access.
- **`allowFailure` only means "this failure does not fail the run"**; how the run is reported is Akan Cloud's
  call. `env` and secret names may not be `CI`, `AKAN_CI_*` or shell names such as `PATH`, and every step gets
  `AKAN_CI_BRANCH`, `AKAN_CI_APP` and the rest of the build's facts.
- `akan pipeline` exits 0 with a plan, 1 with an envelope of errors, and 2 for anything else (no envelope). A lib
  config takes no `pipeline`; the root config takes no app or lib settings.
