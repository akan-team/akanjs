---
description: The client/server boundary and SSR-first rendering for .tsx files and pages.
paths:
  - "apps/**/*.tsx"
  - "libs/**/*.tsx"
  - "apps/**/page/**"
  - "libs/**/page/**"
---

<!-- akan:generated -->

# Client/Server Boundary And SSR

- `"use client";` tops client component files. It is mechanical by role: `Template`, `Zone`, `Util` always carry it
  on line 1; `Unit`, `View` never do. `usePage()` is legal in server files.
- A `"use client"` file re-exports by name (`export { A, B } from "./x"`), never `export *` — the server knows a
  client module only by the names it spells out, so `akan start` / `akan build` stop on a star re-export.
- **Never import across the client/server boundary** (`apps/**`, `libs/**`; `no-import-server-in-client`,
  `no-import-client-in-server`). Client files (`ui/`, `webkit/`, `page/`, `*.store.ts`, every `.tsx`) never import a
  `*.document|dictionary|service|signal.ts`, `srvkit/`, a package `server` entrypoint, or the `db` / `srv` / `sig` /
  `dict` / `option` / `useServer` barrels. Server files (those four suffixes, `srvkit/`) never import a `*.store.ts`, a
  module component, `ui/`, `webkit/`, a package `client` entrypoint, or the `st` / `store` / `useClient` barrels.
  `common/` and `*.constant.ts` obey both. `import type` is legal everywhere; a mixed value-and-type import is not. A
  re-export counts.
- **Server-component discipline** on `page/**`, `*.Unit.tsx`, `*.View.tsx`: no client hook (`useState`, `useEffect`,
  …) or `st` import (`no-import-client-functions`), no `"use client"` (`no-use-client-in-server`), and no inline
  function as a prop except `loader`, `render` and `of` (`non-scalar-props-restricted`). Plain objects and arrays
  cross into a client component as props; a function or a class instance does not.
- **A client component a `_layout.tsx` wraps around the page holds still while the page hydrates**: a provider
  `value` built anew on each render (`useMemo` it) and redrawn by state set on mount drops the page's server HTML
  for its fallback, blank until the page draws again.
- **What a client component draws first from a cookie comes as a prop** from the server, never from `getCookie` in
  `useState`, a server snapshot or the render: the browser's may have changed since, and React drops the server's HTML.
- **Server is the default.** `akan quality ssr` prints each app's and lib's server share: 50% is the floor, and a
  falling share is a regression to justify in the PR or revert. Why, what earns the directive and the ten-step
  playbook (wrap the interaction, split compound components, fetch in the route, hand promises across, …): `ssrRule`
  in the `akan-ui` skill.
