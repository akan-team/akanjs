export interface OfficeFlag {
  name: string;
  type: "boolean" | "string";
  short?: string;
  multiple?: boolean;
  default?: boolean | string;
  value?: string;
  desc?: string;
  hidden?: boolean;
}

export const officeFlags = [
  { name: "json", type: "boolean", default: false, desc: "one event per line on stdout, then exit" },
  { name: "rpc", type: "boolean", default: false, desc: "serve the RPC wire on stdin/stdout" },
  { name: "rpc-listen", type: "string", short: "L", value: "<unix:path|tcp:[host:]port>" },
  { name: "resume", type: "string", short: "R", value: "<id>", desc: "continue a stored session" },
  { name: "model", type: "string", short: "m", value: "<provider>/<id>" },
  {
    name: "session-dir",
    type: "string",
    short: "d",
    value: "<dir>",
    desc: "where sessions are stored (or AKAN_CODE_SESSION_DIR)",
  },
  {
    name: "system-prompt-file",
    type: "string",
    short: "s",
    value: "<path>",
    desc: "replace the agent's instructions with this file",
  },
  { name: "append-system-prompt-file", type: "string", short: "E", value: "<path>" },
  {
    name: "add-dir",
    type: "string",
    short: "D",
    multiple: true,
    value: "<dir>",
    desc: "another directory the file tools may reach; repeatable",
  },
  { name: "compact-at", type: "string", short: "c", value: "<percent>" },
  {
    name: "compact-at-tokens",
    type: "string",
    value: "<tokens>",
    desc: "compact once the conversation holds this many tokens",
  },
  {
    name: "subagents",
    type: "string",
    value: "<n>",
    desc: "let the agent run this many sub-agents at once (default 0: none)",
  },
  {
    name: "subagent-budget",
    type: "string",
    value: "<tokens>",
    desc: "tokens all sub-agents together may spend; 0 is no ceiling",
  },
  {
    name: "subagent-model",
    type: "string",
    value: "<provider>/<id>",
    desc: "the model every sub-agent runs on (default: the main session's)",
  },
  {
    name: "append-subagent-system-prompt-file",
    type: "string",
    value: "<path>",
    desc: "add this file's text to every sub-agent's instructions",
  },
  {
    name: "coordinator",
    type: "boolean",
    default: false,
    desc: "the main session only runs sub-agents, which keep every tool",
  },
  { name: "thinking", type: "boolean", default: false, desc: "print the model's reasoning (text output only)" },
  { name: "rpc-bind-any", type: "boolean", default: false, desc: "as for akan code" },
  { name: "no-rpc-token", type: "boolean", default: false, desc: "as for akan code" },
  { name: "profile", type: "string", default: "office", hidden: true },
  { name: "help", type: "boolean", short: "h", default: false, hidden: true },
  { name: "version", type: "boolean", short: "v", default: false },
] as const satisfies readonly OfficeFlag[];

type OfficeFlagEntry = (typeof officeFlags)[number];

export type OfficeParseOptions = {
  [Flag in OfficeFlagEntry as Flag["name"]]: Omit<Flag, "name" | "value" | "desc" | "hidden">;
};

export class OfficeFlags {
  static readonly column = 36;

  static parseOptions(): OfficeParseOptions {
    const optionOf = ({ type, short, multiple, default: fallback }: OfficeFlag) => ({
      type,
      ...(short === undefined ? {} : { short }),
      ...(multiple === undefined ? {} : { multiple }),
      ...(fallback === undefined ? {} : { default: fallback }),
    });
    return Object.fromEntries(officeFlags.map((flag) => [flag.name, optionOf(flag)])) as OfficeParseOptions;
  }

  static usage() {
    const lines = officeFlags
      .filter((flag: OfficeFlag) => !flag.hidden)
      .map((flag: OfficeFlag) => {
        const head = `${flag.short ? `-${flag.short}, ` : ""}--${flag.name}${flag.value ? ` ${flag.value}` : ""}`;
        return `  ${flag.desc ? `${head.padEnd(OfficeFlags.column - 1)} ${flag.desc}` : head}`;
      });
    return [
      `Usage: akan-office ["<prompt>"] [options]`,
      "",
      "Runs akan code's office profile in the current folder: no akan tools, never asks, sessions stored where you say.",
      "",
      ...lines,
    ].join("\n");
  }
}
