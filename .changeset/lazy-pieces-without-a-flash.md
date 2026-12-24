---
"akanjs": patch
---

A `lazy()` piece no longer flashes its placeholder over what is already there.

- `Piece.preload()` fetches the code ahead, for example on hover, and never rejects: a failed fetch is tried again when
  the piece is drawn.
- A piece whose code is already loaded is drawn at once. It used to show `loading` for a frame every time a new one
  mounted, `ssr: false` pieces included.
- With `suspense: true`, HTML the server drew stays on screen until the code arrives, even if the page passes the piece
  new props meanwhile. It used to be replaced by `loading`.

An app that calls `import()` only to warm a piece's chunk can call `Piece.preload()` instead.

API-compatible: `lazy()` returns the component with `preload` on it; the component itself is typed as before.
