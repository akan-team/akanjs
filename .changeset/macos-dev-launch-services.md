---
"akanjs": patch
---

A macOS desktop dev build (`akan start-desktop`, and `akan-native run`/`dev` without `--headless`) now opens through LaunchServices, as the Finder opens an app, rather than as a child of the CLI.

- **What failed.** macOS asks for the camera, the microphone and notifications on behalf of the responsible process. For a child of the CLI, that is the terminal. The prompt named the terminal, the grant was stored for the terminal rather than the app's bundle id, and a terminal never granted the camera made capture fail with no prompt for the app. So the app's own permission flow could not be tried in a dev build.
- **What it does now.** The CLI runs `open -n -W` on the dev bundle and stops the app by its pid on Ctrl+C or a rebuild. The app's output still reaches the CLI line by line, the page console included. The app gets the environment a Finder launch gets: Finder's `PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `SHELL`, the `AKAN_NATIVE_*` variables and the run's own env. A plugin that resolves the user's commands is therefore tried against the `PATH` it will meet once installed.
- **Unchanged.** A `--headless` run, which the self-test uses, still starts the executable directly: `open -W` does not report the app's exit code. Windows and Linux are unchanged.

Upgrading needs no step. A dev loop that relied on the terminal's camera or microphone grant now gets the app's own prompt once.
