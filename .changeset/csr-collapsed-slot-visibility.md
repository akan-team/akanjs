---
"akanjs": patch
---

fix(ui): a CSR page whose top or bottom inset is 0 no longer paints its bar

The CSR frame marked a collapsed navbar or bottom bar slot `inert` and `aria-hidden` but still painted it. That showed
whenever the slot's layer lets it overflow, as a navbar riding its page (`navbarMotion: "page"`) does — for example a
`topInset: { base: 48, md: 0 }` bar over the page's own header in a desktop window. The CSR slots now take the inset's
visibility as the SSR slots do.
