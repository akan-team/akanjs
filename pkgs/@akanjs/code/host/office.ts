#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { AkanCodeRunner } from "./AkanCodeRunner";

//? The akan CLI's command framework is a third of the memory of an idle agent, and the office profile needs none of
//? it, so this entry parses the same flags itself and starts the engine directly.
const usage = `Usage: akan-office ["<prompt>"] [options]

Runs akan code's office profile in the current folder: no akan tools, never asks, sessions stored where you say.

  --json                              one event per line on stdout, then exit
  --rpc                               serve the RPC wire on stdin/stdout
  -L, --rpc-listen <unix:path|tcp:[host:]port>
  -R, --resume <id>                   continue a stored session
  -m, --model <provider>/<id>
  -d, --session-dir <dir>             where sessions are stored (or AKAN_CODE_SESSION_DIR)
  -s, --system-prompt-file <path>     replace the agent's instructions with this file
  -E, --append-system-prompt-file <path>
  -D, --add-dir <dir>                 another directory the file tools may reach; repeatable
  -c, --compact-at <percent>
  --compact-at-tokens <tokens>        compact once the conversation holds this many tokens
  --subagents <n>                     let the agent run this many sub-agents at once (default 0: none)
  --subagent-budget <tokens>          tokens all sub-agents together may spend; 0 is no ceiling
  --thinking                          print the model's reasoning (text output only)
  --rpc-bind-any, --no-rpc-token      as for akan code
  -v, --version`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: "boolean", default: false },
    rpc: { type: "boolean", default: false },
    "rpc-listen": { type: "string", short: "L" },
    resume: { type: "string", short: "R" },
    model: { type: "string", short: "m" },
    "session-dir": { type: "string", short: "d" },
    "system-prompt-file": { type: "string", short: "s" },
    "append-system-prompt-file": { type: "string", short: "E" },
    "add-dir": { type: "string", short: "D", multiple: true },
    "compact-at": { type: "string", short: "c" },
    "compact-at-tokens": { type: "string" },
    subagents: { type: "string" },
    "subagent-budget": { type: "string" },
    thinking: { type: "boolean", default: false },
    "rpc-bind-any": { type: "boolean", default: false },
    "no-rpc-token": { type: "boolean", default: false },
    profile: { type: "string", default: "office" },
    help: { type: "boolean", short: "h", default: false },
    version: { type: "boolean", short: "v", default: false },
  },
});

if (values.help) {
  process.stdout.write(`${usage}\n`);
  process.exit(0);
}
if (values.version) {
  const { version } = (await import("../package.json")).default;
  process.stdout.write(`${version}\n`);
  process.exit(0);
}

try {
  if (values.profile !== "office")
    throw new Error("akan-office runs the office profile only; use akan code for others.");
  const compactAt = values["compact-at"] === undefined ? null : Number(values["compact-at"]);
  if (compactAt !== null && Number.isNaN(compactAt)) throw new Error("--compact-at takes a percent: 10, 20, … 100");
  const count = (flag: "compact-at-tokens" | "subagents" | "subagent-budget") => {
    const value = values[flag];
    if (value === undefined) return null;
    if (!/^\d+$/.test(value)) throw new Error(`--${flag} takes a whole number`);
    return Number(value);
  };
  const host = { catalog: { list: async () => [], call: async () => null }, openBrowser: () => undefined };
  await new AkanCodeRunner(host).start({ workspaceRoot: process.cwd() }, positionals.join(" "), {
    app: null,
    profile: "office",
    model: values.model ?? null,
    compactAt,
    compactAtTokens: count("compact-at-tokens"),
    subagents: count("subagents"),
    subagentBudget: count("subagent-budget"),
    json: values.json,
    thinking: values.thinking,
    rpc: values.rpc,
    rpcListen: values["rpc-listen"] ?? null,
    interactive: false,
    resume: values.resume ?? null,
    trustWorkspace: false,
    askNetwork: false,
    askCommands: false,
    ask: false,
    rpcBindAny: values["rpc-bind-any"],
    rpcToken: !values["no-rpc-token"],
    addDir: values["add-dir"] ?? [],
    systemPromptFile: values["system-prompt-file"] ?? null,
    appendSystemPromptFile: values["append-system-prompt-file"] ?? null,
    sessionDir: values["session-dir"] ?? null,
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (values.json) process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  else process.stderr.write(`${message}\n`);
  process.exit(1);
}
