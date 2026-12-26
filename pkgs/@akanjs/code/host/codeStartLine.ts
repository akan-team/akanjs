import { AkanCodeEnv } from "@akanjs/devkit/codeAgent";
import type { CodeAgentProfile } from "../wire";

const sandboxLines: Record<string, string> = {
  "read-only":
    "Shell commands run in the operating system's read-only sandbox: they write no file and reach no network. The file tools still write.",
  "workspace-write":
    "Shell commands run in the operating system's sandbox: they write only in the workspace and the temporary folders, and reach no network.",
};

const localLine = ({ approval, network, ui }: CodeAgentProfile) => {
  const asksCommands = approval !== "never";
  const asksNetwork = !!network.askOutside;
  if (!asksCommands && !asksNetwork)
    return "--no-ask: this session runs shell commands and network requests without asking.";
  const commands = !asksCommands
    ? "runs a shell command without asking"
    : ui.canPrompt
      ? "asks before a shell command"
      : "runs the project's own commands and searches, and refuses a shell command that runs other code, throws work away, reaches the network or cannot be read (--no-ask-commands lets it run)";
  const hosts = !asksNetwork
    ? "reaches any host without asking"
    : ui.canPrompt
      ? "asks before an unlisted host"
      : "refuses an unlisted host (--no-ask-network lets it through)";
  const nobody = ui.canPrompt ? "" : "Nobody can be asked in this run. ";
  return `${nobody}The local profile ${commands}, and ${hosts}. It writes files in its folder without asking.`;
};

const presetLines: Record<string, (profile: CodeAgentProfile) => string> = {
  local: localLine,
  web: ({ ui }) =>
    ui.canPrompt
      ? "The web profile asks before it writes a file, and runs shell commands and reaches any host without asking."
      : "Nobody can be asked in this run: the web profile writes files, runs shell commands and reaches any host without asking.",
  pod: () =>
    "The pod profile writes files, runs shell commands and reaches any host without asking. Its boundary is the container around it.",
  office: () =>
    "The office profile writes files, runs shell commands and reaches any host without asking. Its boundary is the account's own file permissions.",
  review: () => "The review profile only reads: it writes no file, runs no shell command and reaches no host.",
};

export const codeStartLine = (profile: CodeAgentProfile) => {
  const line = presetLines[profile.name]?.(profile);
  if (!line) return undefined;
  const sandbox = profile.tools.builtin.includes("bash")
    ? sandboxLines[profile.sandbox ?? AkanCodeEnv.get("AKAN_CODE_SANDBOX") ?? ""]
    : undefined;
  if (sandbox) return `${line} ${sandbox}`;
  if (profile.name !== "local") return line;
  return `${line} It is not a sandbox: it refuses known secret files, but a command that runs can read and change anything you can. --sandbox workspace-write limits what a command writes, and --profile pod inside a container isolates it.`;
};
