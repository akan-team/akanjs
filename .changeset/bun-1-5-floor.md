---
"akanjs": major
"@akanjs/cli": major
"@akanjs/devkit": major
"@akanjs/native": minor
---

Bun 1.5 is the lowest Bun Akan.js runs on. Bun 1.4 is no longer supported: `akan` and `create-akan-workspace` refuse to start on it and say to run `bun upgrade`.

- **Upgrade.** Run `bun upgrade` to 1.5.0 or newer, then `bun install` in the workspace. The default Docker image is `oven/bun:1.5.0-slim`, pinned by digest; an app that sets `docker.image` keeps its own.
- **Dev builds say they are dev builds.** Bun 1.5 builds for production unless told otherwise, so `akan start` now passes `development` to every bundle it makes. Fast Refresh is left out when `NODE_ENV` is `production`, where Bun 1.5 refuses the transform.
- **`NODE_ENV` is read when `akan` runs.** The published CLI used to carry the `NODE_ENV` of the machine that built it, so `NODE_ENV=production akan start` still built development bundles. It now builds them for production, as `akan start` from source already did. Unset `NODE_ENV`, or set it to `development`, to get React's development build and Fast Refresh.
- **A page or layout edit still swaps the route in place.** Bun 1.5's Fast Refresh transform registers a call that takes a function, so `export default page().render(() => …)` looked like a component, which kept the edit inside the page module and left the route showing the old page. Only a function the transform registered counts as a component now.
- **A package file with a top-level await** is still left out of the dev registry and named in the log; the check reads Bun 1.5's message for it.
- **`@akanjs/native`:** `akan-native doctor` expects Bun 1.5.0, and the Linux test image installs it.
