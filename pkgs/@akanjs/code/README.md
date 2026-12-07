# @akanjs/code

[한국어](https://github.com/akan-team/akanjs/blob/main/pkgs/@akanjs/code/README.ko.md) | [Docs](https://akanjs.com/docs) | [npm](https://www.npmjs.com/package/@akanjs/code) | [CLI](https://www.npmjs.com/package/@akanjs/cli)

The coding agent behind `akan code`: its engine, the tools it is given, and its terminal UI.

`@akanjs/cli` defines the `akan code` command, but the agent and the LLM provider SDKs it needs ship here, so a
workspace that never runs `akan code` never installs them.

## Install

Install it in the workspace at exactly the version of `@akanjs/cli`:

```bash
bun add -d @akanjs/code@<akan version>
```

`akan code` names that command when the package is missing or at another version, offers to run it in a terminal,
and otherwise exits with it.

## Usage

```ts
import { CodeAgent } from "@akanjs/code";
```

`@akanjs/code` is the SDK entry for embedding the agent; importing it loads the engine. `@akanjs/code/host` is the
light entry `akan code` loads first, which starts the engine only for the mode it runs in.

The shipped akan skills stay in `@akanjs/devkit` (`@akanjs/devkit/codeAgent`), so `akan agent install` works without
this package.

## Office profile

`akan code --profile office` runs the agent in any folder, not only a workspace: no akan tools, no
`akan verify`, nothing asked, and nothing of the agent's own written into the folder. This package's `host/office.ts`
starts the same profile without the rest of the CLI and takes the same flags; compiled, below, it is `akan-office`:

```bash
akan-office "<prompt>" --json --session-dir <dir> --system-prompt-file <file> --model <provider>/<id>
akan-office "<prompt>" --json --session-dir <dir> --resume <session id>
akan-office --rpc --session-dir <dir>
```

`--add-dir <dir>` lets the file tools reach another directory, and `--append-system-prompt-file` adds to the
agent's instructions instead of replacing them. `turn_end` carries the turn's `usage` and, when a model call
failed, a typed `error` (`auth`, `rate_limit`, `quota`, `overloaded`, `network`, `context`, `malformed_output`,
`other`) with the upstream's HTTP `status` and `code`. SIGINT or SIGTERM ends a running turn as `aborted` and keeps
the session.

One prompt is one turn, retries included. A reply cut by the output limit is continued twice, then the turn ends
as `truncated`. A tool call written out as text is sent back once, then the turn ends with `malformed_output`.
After `--resume`, a call left without a result reads as "outcome unknown, check before relying on it".

Compaction keeps a sectioned summary, the first and latest human messages, and the files touched. The conversation
it replaced is written to `<session dir>/transcripts/<session id>/compaction-<n>.txt`, which the agent may read but
not change. Nothing deletes these files: remove the folder with the session.

Compile it into one file, which needs neither Bun nor `node_modules` where it runs, or run it from source with
`bun node_modules/@akanjs/code/host/office.ts`:

```bash
bun build --compile --splitting --minify --external react-devtools-core \
  node_modules/@akanjs/code/host/office.ts --outfile akan-office
```
