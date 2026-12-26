---
name: akan-validate
description: "Run the akan check loop after editing and fix each failure class the right way — no silencing, no lint-disable, no gaming the checker."
---

<!-- akan:generated -->

# Akan validation loop

## One call does the whole chain

`akan verify` (the `akan_verify` tool in akan code) syncs, lints with fixes, typechecks, builds each
changed app's server and SSR routes, and runs the SSR check for a `.tsx` change — over everything the working tree has changed, in one
process. A changed lib also typechecks every app and lib that uses it, so an error can name a file you did not edit. It prints one line when it passes and one line per problem when it fails. **Run it after editing,
before you say you are done.** In akan code it also runs itself at the end of a turn that changed source.

Never run `akan lint`, `akan typecheck` and `akan build` in turn: that is the same work three times over, at
three times the output. Narrow the one command instead:

- `akan verify <app-or-lib-or-pkg>` — that target whole, changed or not; needed without git.
- `akan verify --lint-only` — the quick pass between edits.
- `akan verify --no-build` — leave the app build out.
- `akan verify --max 0` — every line, when the report ends in `+N more`.
- `fixed N files` in the header means lint rewrote them on disk: re-read before editing them again.
- It exits 3 when it found problems, 2 for a target the workspace does not have, 1 when the run itself broke.

Raw `tsc` misses the generated barrels and reports false errors. Do not reach for it.

## Fixing rules

**Apply the real fix the rule intends. Do not silence the checker.** No blanket lint-disable, no throwaway
re-export, no export-in-place trick, no `as any`, no non-null assertion. Gaming a check is a defect, not a
fix. When a suppression is genuinely right it names the rule the diagnostic printed and carries a reason:
`// eslint-disable-next-line akan/<rule> -- <why>` (`/* eslint-disable akan/<rule> -- <why> */` at the top for a
whole file). The `akan/*` rules scope `apps/` and `libs/`, never `pkgs/`.

- **`bun lint` reports, `bun fmt` formats.** `akan lint` and `akan verify` run both: the formatter lays code out,
  orders imports and sorts classes; nothing else is fixed for you, so an unused import is an error to delete by hand.
- **`akan verify` also runs the rules that need types** (`typescript/no-floating-promises`, …), which `akan lint`
  and the commit hook leave out.
- **`akan lint` prints up to 200 diagnostics** (`--max-diagnostics <n>`, `0` = all).

Common classes and their real fix:

| symptom | fix |
| --- | --- |
| a member "already exists" or conflicts with the base class | you redeclared something Akan generates, usually store CRUD. **Delete your version** and call the generated one — do not rename, cast, or suppress. See `akan-store`. |
| `throw new Error` | a typed `Err` with a dictionary key. See `akan-err`. |
| an edit to a generated file | regenerate instead: `akan sync <app>` or `repair_generated`. |
| a file in the wrong place | relocate to `common/` / `webkit/` / `srvkit/` / `ui/`. Never a sibling helper `.ts` inside `lib/<model>/`. |
| a missing dependency | declare it in the owning app or lib `package.json`. See `akan-deps`. |
| a Tailwind class order or colour complaint | let the formatter sort; use semantic tokens. See `akan-ui`. |

Re-run until clean. If a failure is genuinely outside the scope of what you changed, say so in your reply
instead of forcing it.
