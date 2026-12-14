#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { AkanCodeRunner } from "./AkanCodeRunner";
import { OfficeFlags } from "./officeFlags";

//? The akan CLI's command framework is a third of the memory of an idle agent, and the office profile needs none of
//? it, so this entry parses the same flags itself and starts the engine directly.
const usage = OfficeFlags.usage();

const { values, positionals } = parseArgs({ allowPositionals: true, options: OfficeFlags.parseOptions() });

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
    subagentModel: values["subagent-model"] ?? null,
    appendSubagentSystemPromptFile: values["append-subagent-system-prompt-file"] ?? null,
    coordinator: values.coordinator,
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
