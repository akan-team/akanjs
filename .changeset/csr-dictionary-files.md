---
"akanjs": minor
---

perf(devkit): akan build writes each locale's dictionary beside the CSR chunks, and the page reads only the one it is in

A built CSR page carried every locale's dictionary inside its boot script: `lib/usePage.ts` inlined the whole of
`dict.ts`, API descriptions included, as one object literal, which a WebView parsed and merged at every start whatever
the device's language. `akan build` now writes a file per locale under `csr/_akan/csr/`, named by its content hash as
a chunk is, with the locale's API descriptions in a part of their own that loads where they are shown, as on a
server-rendered page. `bootCsr` reads the file of the device's locale while it builds the route table, and
`router.setLang` turns the page once the other locale's file is in.

Measured on a production app of two locales on a Galaxy S23, three rounds of cold starts on each build: first paint
1,020 to 1,038ms where it had been 1,190 to 1,220ms, the largest content 1,512 to 1,550ms for 1,662 to 1,692ms, the
main thread blocked 624ms for 708ms, and 45MB of heap after start for 48MB. The locale's file took 10ms to fetch.

A native build packs the files its page names into the app's web folder with the chunks, so an over-the-air update
fetches a dictionary only when its texts changed. A locale's file holds the default locale's text for every key it
lacks, since a page no longer holds the default locale to fall back on. The dev CSR artifact and MCP App views stay
one file and keep their dictionary inline.

Upgrade: run `akan sync` (a build does) so `lib/usePage.ts` is regenerated, and rebuild; no code change is needed. A
file that fails to load is logged and the page draws its keys rather than nothing; the next page turn asks for it
again. `bootCsr` takes a second argument, `{ dictionaries }`, which the generated entry passes.
