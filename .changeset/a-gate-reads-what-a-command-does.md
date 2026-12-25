---
"@akanjs/code": patch
"@akanjs/devkit": patch
---

`akan code` decides from what a shell command does whether to ask. Where nobody can answer (one run without a session, a
sub-agent), the `local` profile runs the project's ordinary work: `akan verify`, `sync`, `test`, `preview` and the like,
`bun test`, `tsc`, scripts inside the project, `git` that keeps your work, searches and edits inside the project. It
refuses the rest with a sentence that says why and names the option that allows it. New among what is refused there:

- code given on the line or on input (`python3 -c`, `node -e`, `perl -e`), and a script file outside the project;
- `bunx` or `npx` of a package that is not installed, and an installed tool other than `akan`, `tsc`, `tsgo`, `eslint`,
  `prettier`, `oxlint`, `oxfmt`, `biome`, `vitest`, `playwright test`, `changeset status` and `changeset add` with their
  usual options;
- `git checkout` in every form but `git checkout -b`, so `git checkout main` too (`git switch main` runs);
  `git reset --hard`, `git clean`, `git restore` without `--staged`, `git stash drop`, `git branch -D`; `git fetch`,
  `git pull`, `git clone`;
- `bun install`, `bun add`, `npm install`, `kubectl`, `helm`, `docker run`, `docker build`, and `gh` that changes something;
- `akan` commands that remove, deploy, release, migrate, open a console or start another agent;
- `find -delete`, writes outside the project, `/tmp` included, and programs it does not know, such as `tar` or `kill`;
- a `package.json` script whose text holds a command that is refused on its own (`rm -rf dist` and `curl` count too),
  itself, through another script or in its `pre` or `post` script, and one whose text it cannot read, such as a `for` loop.

If a script of yours runs `akan code "<prompt>"` and counts on one of these, add `--no-ask-commands`, or allow the
command in `~/.akan/code/policy.jsonc`. The run goes on without a refused command, so a CI job can end green with that
step not done. A rule without a `*` covers the command with exactly the options it names, so
`bun install --frozen-lockfile` takes a rule of its own:

```json
{
  "rules": [
    { "tool": "bash", "match": "bun install", "effect": "allow" },
    { "tool": "bash", "match": "bun install --frozen-lockfile", "effect": "allow" }
  ]
}
```

In a session, `a` on such a command covers at most that exact line instead of every later call of the program or its
sub-command; only the reading commands of `kubectl` and `helm` are still remembered by sub-command. A command that throws
work away, `changeset publish` and a package script that is not ordinary work are asked about every time.

The first line of a run now says what its profile does unasked, asks about and refuses, for every profile. On macOS,
`--sandbox` also keeps a command from opening apps, reaching the keychain, the clipboard and the simulators, and stopping
processes it did not start. Encoding AVIF with Bun fails inside that sandbox.
