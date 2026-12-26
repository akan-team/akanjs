---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Name a test `*.ui.test.tsx` to draw a component with your app's store and texts, and answer its endpoints yourself.
`akan test` puts a page around the file, and `mount(<Task.Rename taskId={id} />, { answers })` from `akanjs/test/ui`
draws in it:

- `byRole`, `allByRole` and `byText` find as a person does, and a miss lists what is on the screen. `press`, `type` and
  `key` wait until React and the answers have come to rest. `messages()` holds the toasts, `calls(name)` what an
  endpoint was sent.
- An endpoint the test does not name fails it by name, and nothing reaches a network.
- Each test starts with a clean page, store, session and storage.

The page is drawn on happy-dom, which a workspace installs once: `bun add -d @happy-dom/global-registrator`. Without it
the run stops with that line. A workspace that draws nothing itself needs none: `akan test util` leaves out the drawn tests
an installed library brought along, and says so. A file named `*.test.tsx` runs as before, but one you had already named
`*.ui.test.tsx` is drawn from now on.

`akan sync` and `akan verify` take `<Model>.<Role>.ui.test.tsx` as the suite of the file it names.

API-compatible: `akanjs/test/ui` is a new entry, and `SignalSandbox.forgetCalls` and `replyOf` are new; nothing was
renamed or removed.
