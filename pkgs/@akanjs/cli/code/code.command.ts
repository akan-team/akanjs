import { command, Workspace } from "@akanjs/devkit/command";
import { CodeScript } from "./code.script";

const sandboxOption = {
  desc: "OS sandbox mode for shell commands: read-only, workspace-write, or danger-full-access",
  flag: "x",
  nullable: true,
} as const;

const subagentOptions = {
  subagents: { desc: "sub-agents that may run at once; 0 is none", flag: "S", nullable: true },
  subagentBudget: { desc: "tokens sub-agents may spend; 0 is no ceiling", flag: "G", nullable: true },
  subagentModel: {
    desc: "<provider>/<id> every sub-agent runs on, instead of this session's model",
    flag: "M",
    nullable: true,
  },
  appendSubagentSystemPromptFile: {
    desc: "add this file's text to every sub-agent's instructions",
    flag: "P",
    nullable: true,
  },
  coordinator: {
    desc: "this session only runs sub-agents, which keep every tool the profile gives",
    flag: "O",
    default: false,
  },
} as const;

const rpcOptions = {
  rpcListen: {
    desc: "serve the RPC wire on unix:<path> or tcp:[host:]<port> instead of stdio",
    flag: "L",
    nullable: true,
  },
  rpcBindAny: { desc: "let --rpc-listen bind an address other machines can reach", flag: "B", default: false },
  rpcToken: { desc: "make a --rpc-listen tcp: connection open with its token", flag: "K", default: true },
} as const;

export class CodeCommand extends command("code", [CodeScript], ({ public: target }) => ({
  //? `--profile office` runs in a folder that is not a workspace, so the workspace check waits for the options.
  code: target({ desc: "Run the akan coding agent on a prompt", runsOnWorkspaceRoot: false })
    .arg("prompt", String, { desc: "what the agent should do", nullable: true })
    .option("app", String, { desc: "narrow the agent to one app instead of the whole repo", nullable: true })
    .option("profile", String, {
      desc: "local, pod, review, web, or office (any folder, no akan tools, never asks)",
      default: "local",
    })
    .option("model", String, { desc: "<provider>/<id>, e.g. deepseek/deepseek-flash", nullable: true })
    .option("compactAt", Number, {
      desc: "compact once the context window is this full, in percent: 10, 20, … 100",
      flag: "c",
      nullable: true,
    })
    .option("compactAtTokens", Number, { desc: "compact at this many tokens instead", flag: "k", nullable: true })
    .option("subagents", Number, subagentOptions.subagents)
    .option("subagentBudget", Number, subagentOptions.subagentBudget)
    .option("subagentModel", String, subagentOptions.subagentModel)
    .option("appendSubagentSystemPromptFile", String, subagentOptions.appendSubagentSystemPromptFile)
    .option("coordinator", Boolean, subagentOptions.coordinator)
    .option("json", Boolean, { desc: "print one event per line as JSON", default: false })
    .option("thinking", Boolean, { desc: "print the model's reasoning", default: false })
    .option("rpc", Boolean, { desc: "serve the agent over stdio for another process to drive", default: false })
    .option("rpcListen", String, rpcOptions.rpcListen)
    // `-r` already belongs to `--rpc`, and the short flag is derived from the first letter unless one is given.
    .option("resume", String, { desc: "continue a stored session by id", flag: "R", nullable: true })
    .option("interactive", Boolean, {
      desc: "open the full-screen session even when a prompt is given",
      flag: "i",
      default: false,
    })
    .option("trustWorkspace", Boolean, {
      desc: "start this repo's own MCP servers and extensions for this run without asking",
      flag: "T",
      default: false,
    })
    .option("askNetwork", Boolean, {
      desc: "ask before fetching an unlisted host or running a networking command (local profile)",
      flag: "N",
      default: true,
    })
    .option("askCommands", Boolean, {
      desc: "ask before running a shell command (local profile)",
      flag: "C",
      default: true,
    })
    .option("ask", Boolean, {
      desc: "ask before a shell command or a network request; --no-ask runs this session without asking (local profile)",
      flag: "A",
      default: true,
    })
    .option("rpcBindAny", Boolean, rpcOptions.rpcBindAny)
    .option("rpcToken", Boolean, rpcOptions.rpcToken)
    .option("addDir", String, {
      desc: "another directory the file tools may reach besides the current one; repeatable",
      flag: "D",
      multiple: true,
    })
    .option("systemPromptFile", String, {
      desc: "replace the agent's own instructions with this file's text",
      flag: "s",
      nullable: true,
    })
    .option("appendSystemPromptFile", String, {
      desc: "add this file's text after the agent's own instructions",
      flag: "E",
      nullable: true,
    })
    .option("sessionDir", String, {
      desc: "store sessions in this directory instead of the workspace's .akan/code/sessions (AKAN_CODE_SESSION_DIR)",
      flag: "d",
      nullable: true,
    })
    .option("sandbox", String, sandboxOption)
    .with(Workspace)
    .exec(
      async function (
        prompt,
        app,
        profile,
        model,
        compactAt,
        compactAtTokens,
        subagents,
        subagentBudget,
        subagentModel,
        appendSubagentSystemPromptFile,
        coordinator,
        json,
        thinking,
        rpc,
        rpcListen,
        resume,
        interactive,
        trustWorkspace,
        askNetwork,
        askCommands,
        ask,
        rpcBindAny,
        rpcToken,
        addDir,
        systemPromptFile,
        appendSystemPromptFile,
        sessionDir,
        sandbox,
        workspace,
      ) {
        await this.codeScript.run(workspace, prompt ?? "", {
          app,
          profile,
          model,
          compactAt,
          compactAtTokens,
          subagents,
          subagentBudget,
          subagentModel,
          appendSubagentSystemPromptFile,
          coordinator,
          json,
          thinking,
          rpc,
          rpcListen,
          interactive,
          resume,
          trustWorkspace,
          askNetwork,
          askCommands,
          ask,
          rpcBindAny,
          rpcToken,
          addDir,
          systemPromptFile,
          appendSystemPromptFile,
          sessionDir,
          sandbox,
        });
      },
    ),
})) {}
