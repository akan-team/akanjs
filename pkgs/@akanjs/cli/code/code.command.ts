import { command, Workspace } from "@akanjs/devkit/commandDecorators";
import { CodeScript } from "./code.script";

export class CodeCommand extends command("code", [CodeScript], ({ public: target }) => ({
  //? `--profile office` runs in a folder that is not a workspace, so the workspace check waits for the options.
  code: target({ desc: "Run the akan coding agent on a prompt", runsOnWorkspaceRoot: false })
    .arg("prompt", String, { desc: "what the agent should do", nullable: true })
    .option("app", String, { desc: "narrow the agent to one app instead of the whole repo", nullable: true })
    .option("profile", String, { desc: "local, pod, review, web, or office", default: "local" })
    .option("model", String, { desc: "<provider>/<id>, e.g. deepseek/deepseek-flash", nullable: true })
    .option("compactAt", Number, { desc: "compact once the window is this full (%)", flag: "c", nullable: true })
    .option("compactAtTokens", Number, { desc: "compact at this many tokens instead", flag: "k", nullable: true })
    .option("subagents", Number, { desc: "sub-agents that may run at once; 0 is none", flag: "S", nullable: true })
    .option("subagentBudget", Number, {
      desc: "tokens sub-agents may spend; 0 is no ceiling",
      flag: "G",
      nullable: true,
    })
    .option("json", Boolean, { desc: "print one event per line as JSON", default: false })
    .option("thinking", Boolean, { desc: "print the model's reasoning", default: false })
    .option("rpc", Boolean, { desc: "serve the agent over stdio for another process to drive", default: false })
    .option("rpcListen", String, { desc: "serve RPC on unix:<path> or tcp:[host:]<port>", flag: "L", nullable: true })
    // `-r` already belongs to `--rpc`, and the short flag is derived from the first letter unless one is given.
    .option("resume", String, { desc: "continue a stored session by id", flag: "R", nullable: true })
    .option("interactive", Boolean, { desc: "open the full-screen session with a prompt", flag: "i", default: false })
    .option("trustWorkspace", Boolean, {
      desc: "trust this repo's MCP/extensions for this run",
      flag: "T",
      default: false,
    })
    .option("askNetwork", Boolean, { desc: "ask before unlisted network requests", flag: "N", default: true })
    .option("askCommands", Boolean, { desc: "ask before running shell commands", flag: "C", default: true })
    .option("ask", Boolean, { desc: "ask before commands or network (--no-ask skips both)", flag: "A", default: true })
    .option("rpcBindAny", Boolean, { desc: "let --rpc-listen bind non-loopback addresses", flag: "B", default: false })
    .option("rpcToken", Boolean, { desc: "require auth token on --rpc-listen tcp:", flag: "K", default: true })
    .option("addDir", String, { desc: "additional directory reachable by file tools", flag: "D", multiple: true })
    .option("systemPromptFile", String, {
      desc: "replace the agent instructions from a file",
      flag: "s",
      nullable: true,
    })
    .option("appendSystemPromptFile", String, { desc: "append instructions from a file", flag: "E", nullable: true })
    .option("sessionDir", String, { desc: "store sessions here (AKAN_CODE_SESSION_DIR)", flag: "d", nullable: true })
    .option("sandbox", String, {
      desc: "OS sandbox: read-only, workspace-write, danger-full-access",
      flag: "x",
      nullable: true,
    })
    .option("worktree", Boolean, { desc: "run inside an isolated detached git worktree", flag: "w", default: false })
    .option("acp", Boolean, { desc: "serve Agent Client Protocol (ACP) over stdio", flag: "P", default: false })
    .option("stats", Boolean, { desc: "print workspace token, cache, cost and tool stats", flag: "Q", default: false })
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
        worktree,
        acp,
        stats,
        workspace,
      ) {
        const options = {
          app,
          profile,
          model,
          compactAt,
          compactAtTokens,
          subagents,
          subagentBudget,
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
          worktree,
          acp,
          stats,
        };
        await this.codeScript.run(workspace, prompt ?? "", options);
      },
    ),
})) {}
