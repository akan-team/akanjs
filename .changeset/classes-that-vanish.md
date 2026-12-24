---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"@akanjs/code": patch
---

Classes and files that a build dropped without a word:

- Tailwind classes with a percentage (`from-10%`, `mask-b-from-20%`), the child variants `*:` and `**:`, a container
  query behind another variant (`md:@lg:p-4`), a variable with a fallback in brackets (`bg-(--a,var(--b))`) and a
  bracket in quotes (`before:content-['[']`) compile.
- A stylesheet from an npm package brings its images and fonts: a relative `url()` in it, or in the app's own
  stylesheet, is served from a hashed address, in the phone and desktop apps too. The build warns of one that names no
  file.
- `akan verify` warns of a class in a `className` that reads as Tailwind's and has no CSS (`akan.style.no-css`), such as
  a token no stylesheet declares.
- The lint rules for raw palette colors and daisyUI slots know the palettes `mauve`, `olive`, `mist` and `taupe` and the
  utilities `inset-ring-*`, `drop-shadow-*`, `text-shadow-*`, `inset-shadow-*`, `mask-*`, `scrollbar-*`, `border-bs-*`
  and `border-be-*`. Those classes had no CSS already; they are errors now.
- `akan start` picks up a saved `.json` file that the code imports.

`docker: { libs: "used" }` in an app's `akan.config.ts` keeps the packages and docker steps of libraries the app does not
use out of its image. The default is `"all"`, what every release did: a lib may install a program the app spawns, `ffmpeg`
say, which no scan of the code can see. With the default, `akan build` names in one line what could go.

API-compatible: `DockerOption` gains an optional `libs`, `"all"` unless set.
