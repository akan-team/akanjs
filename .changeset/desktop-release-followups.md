---
"akanjs": minor
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix(native): desktop release follow-ups: the pipeline, update reports, the shell PATH, spawn and the signer's checks

- **`desktop-ota` no longer takes on `ota`'s skip.** A phone bundle and a desktop app are separate releases, so
  `{ use: "ota", when: { branch: "release" } }` beside `{ use: "desktop-ota", … }` packs the desktop app on every
  branch. `desktop-ota` is skipped only with the action before `ota` (`deploy`, `docker` or `build`), and the plan
  contract says an executor treats a failed `ota` the same way.
- **An app installed where the user cannot write reports no failure.** A standard macOS user with the app in a
  root-owned `/Applications` takes each release through the installer, as designed; the update plugin no longer posts
  a `failed` `disk` report for each release.
- **`ctx.userPath()` answers within the 10 s it promises.** The login shell is asked twice (interactive, then login
  only), and the two asks now share one timeout instead of taking up to 20 s.
- **`ctx.spawn(["./run.sh"], { cwd })` runs the file in `cwd`.** A command with a folder in it was looked up from the
  app's working folder.
- **`fillManifest` refuses a desktop `sequence` not larger than the template's `build`**, which the installed apps
  would not take, and **`updateEnvelope` refuses a key that is not one of `updates.publicKeys`**, which every app
  would refuse.

**Upgrading.** A signer that calls `updateEnvelope(bytes, publicKey, signature)` (added in 3.4.0-rc.0) passes the
config's `updates.publicKeys` as a fourth argument: `updateEnvelope(bytes, publicKey, signature, publicKeys)`. Nothing
else needs a change.
