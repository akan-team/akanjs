---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"akanjs": patch
---

Under `akan start`, the open page shows what was saved in cases where it kept the old state until a reload or a restart.

- **A module or a list added while the server runs** is in the server's render at once. Every page with client code
  answered with an empty shell, or said the new list was not registered, until `akan start` was started again.
- **A service or `srvkit/` file saved** shows in an open server-rendered page: once the server is back, the page asks for
  its data again. It keeps its state, what was typed and where it was scrolled, also when the answer fails.
- **A component saved after a break of five minutes, or around a crash of the builder,** is in the server's HTML too, and
  a page or a shared file saved around such a crash is shown. They stayed old until the same file was saved again.
- **A component that throws** no longer leaves the page blank after the fix: the save that mends it reloads the page.
- **A mistake in `akan.config.ts`** does not stop an `akan start` that runs. Its pages answer as before, the message names
  the file and the line, and the save that mends it restarts the server. Every page answered 500 meanwhile.
- **The "Build failed" box** goes once a build of the page is green again, or with the page it was about. A page that
  failed to render is told to the tabs that show that page, no longer to every tab.
- A client file that does not parse is named by its path, not `input.tsx`.
- A build that fails because a checkout took a module away says to run `akan sync <app>`.
