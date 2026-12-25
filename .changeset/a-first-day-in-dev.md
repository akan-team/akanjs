---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

**A build now stops at a font list it cannot read.** The build takes the fonts of a root layout from its source, without
running it. A list from `.map()`, from another file or from a function used to give a warning in the log and an app
without its fonts: the files were removed as unread, and every request for one answered 404. `akan verify` and
`akan build` now fail there, with the file, the line and the value. If your build stops, write the list out in
`.fonts([...])`, or keep it in a `const` of the same file: a const, a spread of one and `${folder}/name.woff2` are read
now, also inside an entry, where an unread `subsets` or `src` had gone unnoticed.

**`akan sync` no longer writes over an `env/env.server.type.ts` that a person edited.** It stops and says where the lines
belong: an option every environment shares goes in `env/env.server.ts`, which git tracks, and a secret in
`env/env.server.<environment>.ts`. If you put something into that file, the next `akan sync`, `akan verify`, `akan start`
or `akan build` stops with that sentence: move the lines, delete the file and run it again. The file now says in its first
line that it is generated.

The first `akan start` of a new app no longer spends most of its time on fonts. It packs them as WOFF, which takes a
fraction of the time and holds the same letters; `akan verify` does so too. `akan build` still writes WOFF2. A font list
changed while `akan start` runs reaches the page without a restart.

`akan start` brings the pages back once the code compiles again. A config file saved while it did not compile left every
page at 404 until the server was stopped and started by hand.

`akan verify` ends a type error with the line that says what is wrong, such as "Property 'note' is missing", and
`--format json` keeps the whole text under `detail`. It no longer tells a component that hands a function to another one
to move to a server file, and takes a comment such as `// draft -> opened` for what the guide asks for.

Lint's refusal of `@libs/shared/lib/file/file.constant` names the import that works:
`import { cnst as shared } from "@libs/shared"`, then `field(shared.File)`.
