# Contributing to Akan.js

Thank you for your interest in contributing to Akan.js. This guide is a starting point for opening issues,
submitting pull requests, and keeping changes reviewable.

## Project Shape

Akan.js is a Bun-first TypeScript monorepo.

- `pkgs/akanjs`: framework package, runtime surfaces, CLI, devkit, and tooling.
- `apps`: application examples and product surfaces built with Akan.
- `libs`: shared domain and utility libraries.
- `infra`: deployment, Helm, edge, and CI/CD assets.

When changing framework code, prefer existing package subpaths and keep the root `akanjs` entrypoint small.
Runtime boundaries are part of the package design.

## Before You Start

- Search existing issues and pull requests before opening a new one.
- Keep changes focused on one concern at a time.
- Prefer existing patterns over new abstractions.
- Avoid broad formatting-only changes unless the pull request is explicitly about formatting.
- Do not commit secrets, generated credentials, local `.env` files, or private deployment values.

## Development

Install dependencies with Bun:

```bash
bun install
```

Useful commands:

```bash
bun run akan lint-all --fix=false
bun run akan build <appName>
bun run akan start <appName>
```

After changing application source code, verify the affected app when practical:

```bash
bun run akan start <appName>
bun run akan build <appName>
```

## Pull Request Guidelines

A good pull request should include:

- A short explanation of the problem and the approach.
- Screenshots or recordings for visible UI changes.
- Tests, examples, or manual verification notes for behavior changes.
- Notes about breaking changes, migration steps, or follow-up work.

Reviewers should be able to understand the change from the pull request description and the diff without
reverse-engineering unrelated context.

## Health Numbers

`infra/test/health/record.txt` records, per file, six things that no other check holds: unchecked casts
(`as unknown as`, `as any`, `as never` and the non-null `!`, tests aside), comments that suppress the linter or the
type checker, tests that never run (`.skip`, `.todo`, `.failing`), and value imports that lead back to their own file.
The last two make a test fail by chance: a wait that goes on when what it waits for never came, and a claim on how
long something took. Wait with `until` of `akanjs/test`, which throws at its end, and set the clock or count the steps
instead of timing them. A package may hold as many as its files are recorded for, and no more.

`bun run health` prints them per package and lowers the record to what the source holds now. Run it when you removed
one of them or moved one to another file, and commit the record with the change. CI runs the same check in the Lint job.

When it is red:

- **A number rose.** The output lists the lines and how to do without them. When there is no better way, run
  `bun run health --raise "<why>"`: the reason lands beside the count, where the reviewer reads it.
- **A file is recorded with another count than it holds.** Your branch changed the count: run `bun run health` and
  commit the record. A branch that did not touch the file is never asked to.
- **The record conflicts in a merge**, as when two branches changed the count of one file: keep the higher count of
  the two, then run `bun run health`.

A path with nothing under it is a file that holds none any more. It stays so that two branches can change the lines
above and below it, and `bun run health --tidy` drops such paths at a moment with few branches open.

How large a file, a function and a class may be is held by `akan lint` and each package's `akan.baseline.json`.

## Sizes

CI holds what a pull request adds itself against its base, so two that each add a little pass one after the other, and
no recorded number is there for both to change:

- **What a build ships and a page loads.** The Route JS budget and bundle size job builds `minimal` and the docs site of
  both, on one machine. A file of the server may grow by 8 KB, and a page or the client by 4 KB or 1%. Locally:
  `bun run testGates --only=bundle,pages --build --base=upstream/main`, which keeps the base's build in
  `local/gate-base`.
- **What an agent reads**, in the Lint job: a document may grow by 256 bytes or 2%. `bun run agent:budget` writes the
  documents and compares them with main.

More than that needs a reason, on a line of its own in the message of any commit of the branch. The check prints the
line to fill in, and a branch that joins others brings theirs along:

```text
Grows: server.js by 12 KB: the gRPC client is part of the server now
Grows: akan pages by 6 KB: the menu is drawn on the client
Grows: .claude/rules/akan/page.md by 900 bytes: what a page may load
```

What all branches add up to is bounded too: a tenth above `infra/test/gates/baselines.json` for a build, and the
ceilings in `infra/test/agentDocs/AgentDocs.ts` for the documents. Only the branch that takes a size past one is asked
to shrink it or to raise the number, with `bun run testGates --only=bundle,pages --update` or by hand.

## Coverage

The Coverage job of CI merges the reports of every suite, of the processes the suites start and of the Postgres and
Redis run into one table, in the summary of the run. On a pull request it is red when tests run less than half of the
code the change adds to a file, counted from 20 new lines on. A line that only moved is not new.

When it is red, add a test that runs the lines it names. Code that no machine of CI can run, such as a build with Xcode,
goes into `CoverageFloor.elsewhere` with what does run it. `bun infra/test/runCoverage.ts` prints the table for the
reports that `akan test <package> --coverage` left in `local/coverage`.

## Public API

`api-report/akanjs/` at the repository root records the public API of `akanjs`, one report per entry point, as its
declaration emit states it. Each report also lists, under "Referenced, not exported", the declarations its exports
name that no entry point exports, such as the `X_base` const of a mixin class. After changing an export or anything
it names, rewrite the reports and commit them with the change:

```bash
bun run api:report
```

`bun run api:report --names` lists the exports nobody has decided on: not marked, and not explained anywhere.

CI fails when the reports no longer match the source, and on a pull request it compares them with the base branch:

- A new export says who it is for, or CI fails: name it on a docs page, in a guide or in a README, or mark its
  declaration `/** @internal */`. One that an app, a library or a scaffold here imports, or that a public name's
  declaration states, is public already.
- An `@internal` name may change without a note once its mark is on the base branch. Removing one still needs what any
  removal needs. CI also fails on a mark that has become wrong, because a page names the name or a public declaration
  states it.
- Removing an export, or changing its declaration or a referenced one, needs a changeset that bumps `akanjs` by
  `minor` (or `major`) and says how to upgrade. CI prints the old and the new text of each change.
- A change that only adds to a declaration, such as a new optional property or union member, counts too: the check
  cannot tell it is compatible. When existing code keeps compiling and behaving as before, a `patch` changeset passes
  with a line of its own that says why: `API-compatible: <why>`. A removed export never passes that way.
- A break the maintainers chose to ship in a patch, a removed export included, passes under a `patch` changeset with
  a line of its own that says how to upgrade: `API-breaking: <how to upgrade>`.
- A release pull request has no changeset to show, since `changeset version` removed them. It passes instead when
  `pkgs/akanjs/package.json` moves `akanjs` a minor or a major above the base and `pkgs/akanjs/CHANGELOG.md` has that
  version's entry, which now holds the upgrade notes. A patch release carrying a changed declaration passes only when
  its entry keeps an `API-breaking:` line, or removes no export and keeps an `API-compatible:` line, so a folded
  release note has to carry one.
- Mark an export `/** @deprecated <what instead> */` and release that before removing it. The report shows the tag,
  and adding or removing it is not a change.
- `exports` names every public subpath and holds no wildcard: a file reachable only through `akanjs/server/*` was
  public without anyone choosing it. Add a named entry for a file a consumer must import.

## Releasing

`akanjs`, `@akanjs/cli`, `@akanjs/code`, `@akanjs/devkit`, `@akanjs/language` and `create-akan-workspace` release as
one version. Only `.github/workflows/npm-publish.yml` publishes them to npm: the registry trusts that workflow by its
filename and its `npm-publish` environment, signs provenance for what it publishes, and no token is stored anywhere.

A release candidate needs no step. `rc` is fast-forwarded to `main` once CI passes there, and every push to `rc`
publishes the next `<version>-rc.N` of the version the pending changesets will release, under the `rc` dist-tag.

A stable release is a pull request and one dispatch:

1. Branch `release/<version>` from `main`. To have the release read as one note, fold the changesets into one first,
   as its own commit. Run `bun run changeset:version` and commit what it writes: the versions, the changelogs, and the
   changesets it removes.
   Then run `bun apps/akan/script/checkDocsNames.ts --changelog --strict`: it lists each name in the new changelog
   entry that no docs page and no entry of `apps/akan/script/docsNamesAllowlist.json` mentions. Each pull request
   already failed on the names its own changesets added, and on an `API-breaking:` line the upgrade page does not cover.
2. Open the pull request and merge it with a merge commit, not a squash, so the hashes the changelog names stay in
   history. It may also carry a change `main` does not have yet, an API change included: the API report check reads
   the version it releases (see Public API), so no pull request has to land that change first.
3. Before anything else merges, and once CI is green on the merge commit, dispatch the workflow on `main`. The run
   that publishes leaves out the tests of the libs and apps, the terminal run and the page budget, so it refuses a
   commit whose own CI run is red or not over; it also prints how the last nightly run ended, which it leaves to you.
   A pull request that was up to date with `main` has tested that very tree, and then there is nothing to wait for.
   `gh workflow run npm-publish.yml --ref main` is a dry run, worth one when the workflow or the packaging changed
   since the last release: it checks the commit, runs CI, builds, verifies and packs the tarballs, and runs
   `npm publish --dry-run` on each in the publish job.
4. `gh workflow run npm-publish.yml --ref main -f dry_run=false` publishes. After the same steps it publishes each
   tarball under `latest` once the registry serves the packages it depends on, waits until every one is served, tags the
   commit `v<version>`, creates the GitHub release from the version's entry in `pkgs/akanjs/CHANGELOG.md`, and
   dispatches `vscode-publish.yml` for the editor extension. npm takes 9 to 14 minutes to serve `akanjs` after it took
   the tarball, and took 55 for 4.0.11; new installs get the release before until then. Runs of the workflow queue
   one behind another, so it waits for an rc run under way; the rc run of the release commit itself publishes nothing.

The run refuses a commit that is no release before CI starts: a changeset left in `.changeset`, packages that carry
different versions or a prerelease, a version npm already has for any of them, no changelog entry for it (or one
past the 125,000 characters a GitHub release holds), or no green CI run of the commit or its tree. `bun run akan check-release` gives the same answer locally, and
`bun run akan deploy-akan --registry npm --test false --pack-to <dir>` packs the same tarballs with their
`publish.json` and `release-notes.md`.

A fix for an earlier major is released from a branch of its own, `release/<major>.x`, cut from that major's last tag. The
steps are the same with that branch in place of `main`, down to `gh workflow run npm-publish.yml --ref release/3.x`:

- npm tags it `latest-<major>`, since it refuses `v3`, which reads as a version range. The GitHub release is not marked
  as the latest one, and the editor extension is not released again.
- The run refuses a version of another major, one below what npm already has of that major, and a major that still is
  npm's `latest`. On `main` it refuses a version below `latest`.
- It runs the workflow and the tooling of that branch. One cut from a tag before 4.0.2 first needs these from `main`:
  `npm-publish.yml`, the branches `ci.yml` runs on, and `pkgs/@akanjs/cli/maintainer` with its line in
  `commandModules.ts`.
- An earlier major has no rc. `--registry local` below takes a test build of the branch.

When a job fails after the pack, re-run the failed jobs of that run rather than dispatching again: the publish job
goes on from the first package npm lacks, and a new dispatch is refused once npm has one package of the version. If a
change with a changeset reaches `main` between the merge and the dispatch, run `bun run changeset:version` again and
release the version that gives. GitHub can refuse the workflow's token the tag, or the release, on a commit whose
workflow files are not those of `main`: push the tag or create the release by hand, and the re-run takes it as done.

`akan deploy-akan` publishes nothing to npm from a machine. `--registry local` publishes to a local registry: a
release version only from a clean and pushed tree, and with `--prerelease <id>` a test build of any tree.

The repository settings this relies on: the `npm-publish` environment admits the branches `rc` and `main`, each open
`release/<major>.x` by its full name, and no other, since entering it is what lets a run publish, and each package's
trusted publisher on npm names `npm-publish.yml` and that environment.

## Coding Style

- Use TypeScript and Bun-first workflows.
- Follow the existing file layout, naming conventions, and module boundaries.
- Format with `bun fmt --no-script`, which reads the repository's `bunfig.toml`.
- Keep code readable six months from now: clear declarations beat clever shortcuts.
- Add comments only when they explain non-obvious behavior or decisions.
- Under `server/`, `service/` and `signal/`, fail with an `AkanError` subclass carrying a code a caller can branch on,
  never a bare `Error`. `akan lint` fails when the package's total of bare `Error`s, held in `akan.baseline.json`,
  grows, and `bun run error:codes` regenerates the error-code reference a code change touches.
- A test waits for what it checks, with `until` of `akanjs/test` or a promise the code settles, not for a fixed moment:
  a busy runner is slower, and a timer on Windows ticks every 15.6 ms. `bun lint` reports a wait of up to 50 ms before
  something is expected. The places from before the rule are recorded per file in `infra/lint/fixedWaits.json`, whose
  total only shrinks: `bun infra/lint/recordFixedWaits.ts` writes it anew after one is gone or its file has moved.

## Reporting Issues

When reporting a bug, include:

- The Akan.js version or commit.
- The Bun version and operating system.
- A minimal reproduction or the smallest code sample that shows the problem.
- Expected behavior and actual behavior.
- Relevant logs, stack traces, or screenshots.

For feature requests, describe the business problem first, then the API or behavior you would like to see.

## License

By contributing to this repository, you agree that your contributions will be licensed under the MIT License.
