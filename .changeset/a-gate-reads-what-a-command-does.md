---
"@akanjs/code": patch
"@akanjs/devkit": patch
---

`akan code` decides from what a shell command does whether to ask. Where nobody can answer (one run without a session, a
sub-agent), the `local` profile runs the project's ordinary work: `akan`, `bun test`, package scripts, scripts inside the
project, `git` that keeps your work, searches and edits inside the project. It refuses the rest with a sentence that says
why and names the option that allows it. New among what is refused there: an interpreter given code on the line
(`python3 -c`, `node -e`), `bunx` of a package that is not installed, `git reset --hard`, `git clean`, `git checkout` of a
file, `find -delete`, `git fetch`, `bun install`, writes outside the project, and programs it does not know.

If a script of yours runs `akan code "<prompt>"` and counts on one of these, add `--no-ask-commands`, or allow the
command in `~/.akan/code/policy.jsonc`:
`{ "rules": [{ "tool": "bash", "match": "bun install", "effect": "allow" }] }`.

In a session, `a` on such a command covers that exact line instead of every later call of the program. The first line of a
run now says what its profile does unasked, asks about and refuses, for every profile. On macOS, `--sandbox` also keeps a
command from opening apps, reaching the keychain, the clipboard and the simulators, and stopping processes it did not
start. Encoding AVIF with Bun fails inside that sandbox.
