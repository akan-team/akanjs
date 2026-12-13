---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

feat(cli): a service module with no endpoint is its service alone

`akan create-service` writes a signal, a store and a dictionary beside the service, and a module that only works for
other modules had to keep all three empty: `akan sync` imported each into the generated `lib/dict.ts`, and
`akan doctor` reported `module-shape-invalid` without them. Now a service module needs only its `*.service.ts` and
abstract. With no `*.signal.ts`, the generated `lib/sig.ts` registers an empty signal for it, so the server still
mounts the service. With no `*.dictionary.ts`, `lib/dict.ts` leaves the module out, and without a store `lib/st.ts`
already did. A module that keeps its signal also keeps its dictionary, where its endpoint text is read from; the
doctor still asks for it.

Upgrade: no step is needed. To drop the empty files of an existing service module, delete them and run
`akan sync <app-or-lib>`.
