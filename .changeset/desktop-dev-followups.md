---
"akanjs": minor
---

Three desktop issues found while running dev builds are fixed: a deep link opened in a second launch on macOS now reaches the running instance, and a dev build's tray icon and extra windows now load from the dev server.

- **macOS: a second launch hands over the link it was opened with.** A second copy of the app, or `open -n`, opened with a link used to hand the running instance an empty argument list, and the link was lost: macOS delivers a link as an event once an event loop runs, never as an argument. The second launch exits before its window, in single-instance's launch phase. It now runs a windowless event loop for up to 0.6 s to receive the link, then hands it over with its arguments. A second launch without a link takes that 0.6 s longer to exit. New: `ctx.launch.openedUrls()` for a desktop plugin's setup, and the shell's C ABI 0.3 (`akan_native_launch_urls`).
- **Dev builds: a tray icon path loads.** A dev build's bundle holds only `index.html`, so the shell could not find an icon such as `/tray.png` in `public/`. In a dev build the tray plugin now fetches the icon from the dev server and hands the shell a file URL. A dev server that answers with its HTML page shell is not taken as an icon. The fetched copies are removed when the app quits.
- **Dev builds: a new window's page loads.** `window.create({ path })` opened a page the dev server answered with nothing, because the server answers a page only with the first page's query (`?csr=true&akanMobileTarget=…`). In a dev build, the query parameters of the first page that the path lacks are now added to it. A parameter the path names itself is kept as it is.
- New: `ctx.devServer` (`{ url, startPath }`, `null` in a release build) for desktop plugins.

Upgrade: no step for an app. A test that builds its own `DesktopContext` adds `devServer: null` and a `launch.openedUrls` that resolves to `[]`.
