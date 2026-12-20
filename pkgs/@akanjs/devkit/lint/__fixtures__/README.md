# akan lint rule fixtures

One folder per rule of the `akan` lint plugin (`lint/plugin/rules/`); a folder covering a rule split in two
severities stands for both ids. `akanLintRules.test.ts` lints every case with `bun lint` and asserts `bad`
reports **exactly** the marked lines and `good` reports nothing — so a rule that stops matching fails the suite
instead of going quiet, and a rule added without a fixture fails it too.

## Contract

- One case per line. In `bad`, `// @flag` marks a line the rule must report as an error and `// @warn` one it
  must report as a warning; `// @ok` marks a line in `good`.
- The `bad` assertion is exact, not containment: every marked line is reported once, at its marker's severity,
  and nothing else is. A marked line nobody reported is a pattern that stopped matching, a reported line nobody
  marked is the rule reaching further than the fixture claims, a line reported twice is one site reported
  twice, and a different severity is a tier that moved.
- `good` is the half that matters most: an over-matching rule is what makes developers distrust the gate.
- `fixture.json` is optional:
  - `path` — where the source is written inside the temp workspace, for a rule that reads the file's path
    (`no-deep-internal-import`, `no-redeclare-predefined-endpoint`). Its extension also picks which of
    `bad.ts` / `bad.tsx` is read.
  - `expect: "file"` — for a rule whose span is the whole file (`no-bang-comment-in-client`), where there is
    no per-line diagnostic to match. `bad` must report at least once.
- A rule with two independent gates gets one subfolder per gate (`no-init-fetch-in-client/{use-client,store-file}`).
- These files are excluded from the repo's own lint run (`infra/lint/repoLintConfig.ts`), from Biome's formatter
  (root `biome.json` `files.includes`) and from `tsc` (`tsconfig.json` `exclude`), because they reference
  undeclared identifiers on purpose and the formatter would reorder the class strings the vocabulary fixtures test.
