---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build` gives the same files for the same commit, env values and Bun, in whatever folder it runs. Names of client
and server files hung on the checkout's path, so a CI that builds in a new folder each time made every open tab reload
after a deploy and fetch React and the other shared files again. Only `akan.build.json`, which says when the build was
made, still differs.

- The build's id follows its content instead of the clock. After a deploy that changes nothing a tab can hold, an open
  tab keeps its layouts on the next move, where it was sent the whole page.
- Fonts declared in several layouts come out in the order of the pages. It was the order in which the files were read.
- The browser-only build takes the production branch of an npm package that names `__dirname`. It shipped the
  development one.

A bundled CommonJS package that reads files beside itself through `__dirname` now looks for them from where the built
server lies, no longer at the path it was built at.

API-breaking: if you copy `dist/apps/<app>` elsewhere on the machine that built it and a bundled package reads its own
files, name that package in `externalLibs` of `akan.config.ts` and install it with the copy.
