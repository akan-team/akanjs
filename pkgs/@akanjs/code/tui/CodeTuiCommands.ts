import type { CodeAgent } from "../agent/CodeAgent";
import type { CodeTranscript } from "../wire";
import { CodeTuiCommandRunner } from "./CodeTuiCommandRunner";
import type { CodeTuiOverlay } from "./CodeTuiOverlay";

export interface CodeTuiCommandContext {
  agent: CodeAgent;
  transcript: CodeTranscript;
  overlay: Pick<CodeTuiOverlay, "open" | "openSessions">;
  runner: CodeTuiCommandRunner;
  say: (text: string) => void;
  fail: (error: unknown) => void;
  quit: () => void;
  send: (text: string, deliverAs?: "followUp") => void;
  resetSession: () => void;
  clearScreen: () => void;
  toggleThinking: () => boolean;
}

export interface CodeTuiCommand {
  name: string;
  desc: string;
  arg?: string;
  aliases?: readonly string[];
  run: (ctx: CodeTuiCommandContext, argument: string) => void;
}

export class CodeTuiCommands {
  static readonly all: readonly CodeTuiCommand[] = [
    {
      name: "help",
      desc: "list these commands and the keys",
      run: (ctx) => ctx.overlay.open("help", CodeTuiCommands.help()),
    },
    {
      name: "tools",
      desc: "what this session can call",
      run: (ctx) => {
        const tools = ctx.transcript.info?.tools ?? [];
        ctx.overlay.open("tools", `${tools.length} tools\n\n${tools.join(" · ")}`);
      },
    },
    {
      name: "model",
      desc: "switch model, or pick from what is available",
      arg: "[<provider>/<id>]",
      run: (ctx, argument) => void ctx.runner.setModel(argument),
    },
    {
      name: "effort",
      desc: "how hard the model thinks before it answers",
      arg: "[<level>]",
      run: (ctx, argument) => void ctx.runner.setEffort(argument),
    },
    {
      name: "thinking",
      desc: "show the model's reasoning, or fold it away again",
      run: (ctx) =>
        ctx.say(ctx.toggleThinking() ? "showing the model's reasoning" : "reasoning folded back to one line"),
    },
    {
      name: "compact",
      desc: "summarise the conversation to free the window",
      arg: "[notes]",
      run: (ctx, argument) => void ctx.agent.compact(argument || undefined).catch((error: unknown) => ctx.fail(error)),
    },
    {
      name: "autocompact",
      desc: "how full the window gets before it is summarised",
      arg: "[<percent>]",
      run: (ctx, argument) => void ctx.runner.setAutoCompact(argument),
    },
    {
      name: "abort",
      desc: "stop the running turn (add `all` for background tasks)",
      arg: "[all]",
      run: (ctx, argument) => void ctx.agent.abort({ all: argument === "all" }),
    },
    {
      name: "queue",
      desc: "queue a follow-up prompt to run after this turn finishes",
      arg: "<text>",
      run: (ctx, argument) => {
        if (!argument) return ctx.overlay.open("queue", "Usage: /queue <message to run after this turn>");
        ctx.send(argument, "followUp");
      },
    },
    {
      name: "clear",
      desc: "wipe the screen; the model keeps the conversation",
      run: (ctx) => {
        ctx.clearScreen();
        ctx.say("screen cleared · the model still remembers · /compact shortens what it carries");
      },
    },
    {
      name: "name",
      desc: "name this session",
      arg: "<text>",
      run: (ctx, argument) => {
        if (!argument) return ctx.overlay.open("name", "Usage: /name <what this session is about>");
        ctx.agent.setName(argument);
        ctx.say(`session named ${argument}`);
      },
    },
    {
      name: "fork",
      desc: "continue this conversation twice; the copy takes over here",
      arg: "[name]",
      run: (ctx, argument) => void ctx.runner.fork(argument),
    },
    {
      name: "new",
      desc: "start a fresh session without leaving",
      run: (ctx) =>
        void ctx.agent
          .newSession()
          .then(() => {
            ctx.clearScreen();
            ctx.resetSession();
            ctx.say("started a fresh session");
          })
          .catch((error: unknown) => ctx.fail(error)),
    },
    {
      name: "resume",
      desc: "pick a past session to reopen",
      arg: "[query]",
      run: (ctx, argument) => ctx.overlay.openSessions(argument || undefined),
    },
    {
      name: "diff",
      desc: "view uncommitted changes since the last snapshot",
      run: (ctx, argument) => void ctx.runner.diff(argument),
    },
    {
      name: "undo",
      desc: "take back what this session changed since your last prompt; `all` takes your own edits back too",
      arg: "[all]",
      run: (ctx, argument) => void ctx.runner.undo(argument),
    },
    { name: "redo", desc: "restore files undone by /undo or /rewind", run: (ctx) => void ctx.runner.redo() },
    {
      name: "rewind",
      desc: "pick a checkpoint and take back what this session changed since; `all` as for /undo",
      arg: "[id] [all]",
      run: (ctx, argument) => void ctx.runner.rewind(argument),
    },
    { name: "status", desc: "session summary, cost, context and limits", run: (ctx) => void ctx.runner.status() },
    { name: "tasks", desc: "list running background sub-agent tasks", run: (ctx) => void ctx.runner.tasks() },
    { name: "hub", desc: "open the interactive sub-agent hub (Alt+A)", run: (ctx) => void ctx.runner.hub() },
    {
      name: "plan",
      desc: "enter read-only plan mode before editing (or `/plan off` to exit)",
      arg: "[goal|off]",
      run: (ctx, argument) => {
        if (argument.toLowerCase() === "off") {
          ctx.agent.setPlanMode(false);
          return ctx.say("exited plan mode · edits unlocked");
        }
        const planFile = ctx.agent.setPlanMode(true, argument ? argument.slice(0, 32) : "plan");
        if (!planFile) return ctx.say("plan mode is unavailable in this profile");
        const brief = `Plan mode is active (read-only; edits locked). Inspect the codebase, write your plan to ${planFile}, and call exit_plan_mode when ready for approval.`;
        ctx.send(argument ? `${brief} Goal: ${argument}` : brief);
      },
    },
    {
      name: "review",
      desc: "ask the agent for a read-only review of uncommitted changes",
      run: (ctx) =>
        ctx.send(
          "Review the uncommitted changes in this workspace using read-only tools (git diff / git status). Report concrete defects, edge cases, and convention violations with file:line citations. Do not edit files.",
        ),
    },
    {
      name: "reload",
      desc: "reload this session so MCP servers and extensions refresh",
      run: (ctx) => void ctx.runner.mcp("reload"),
    },
    {
      name: "export",
      desc: "write the conversation transcript to a markdown file",
      arg: "[path]",
      run: (ctx, argument) => void ctx.runner.exportTranscript(argument),
    },
    {
      name: "agents",
      desc: "what a sub-agent may be, and what one may spend",
      run: (ctx) => ctx.overlay.open("agents", ctx.runner.agentList()),
    },
    {
      name: "mcp",
      desc: "the MCP servers this session reached",
      arg: "[add|remove|login|reload]",
      run: (ctx, argument) => void ctx.runner.mcp(argument),
    },
    {
      name: "allowed",
      desc: "the commands this session runs without asking",
      arg: "[clear]",
      run: (ctx, argument) => void ctx.runner.allowed(argument),
    },
    {
      name: "peers",
      desc: "the other akan code sessions running here",
      run: (ctx) => ctx.overlay.open("peers", CodeTuiCommandRunner.peerList(ctx.agent.peers())),
    },
    {
      name: "msg",
      desc: "hand a message to another session",
      arg: "<peer> <text>",
      run: (ctx, argument) => void ctx.runner.message(argument),
    },
    { name: "quit", desc: "leave the session", aliases: ["exit"], run: (ctx) => ctx.quit() },
  ];

  static find(name: string) {
    return CodeTuiCommands.all.find((command) => command.name === name || command.aliases?.includes(name));
  }

  static run(line: string, ctx: CodeTuiCommandContext) {
    const [name = "", ...rest] = line.slice(1).split(" ");
    const command = CodeTuiCommands.find(name);
    if (!command) return ctx.overlay.open("unknown command", `There is no /${name}.\n\n${CodeTuiCommands.help()}`);
    command.run(ctx, rest.join(" ").trim());
  }

  /** The command prefix under the caret, or undefined once the caret has left the command's first word. */
  static prefixOf(text: string, caret: number) {
    if (!text.startsWith("/")) return undefined;
    const head = text.slice(0, caret);
    if (/\s/.test(head) || head.includes("\n")) return undefined;
    return head.slice(1);
  }

  static matches(prefix: string) {
    const needle = prefix.toLowerCase();
    return CodeTuiCommands.all.filter((command) => command.name.startsWith(needle));
  }

  static help() {
    const usage = (command: CodeTuiCommand) => `/${command.name}${command.arg ? ` ${command.arg}` : ""}`;
    const column = Math.max(...CodeTuiCommands.all.map((command) => usage(command).length)) + 2;
    const list = CodeTuiCommands.all.map((command) => `${usage(command).padEnd(column)}${command.desc}`).join("\n");
    return [
      list,
      "",
      "Keys: enter send · shift+enter newline · ↑↓ move (history at the edges) · ←→ move",
      "esc interrupt · esc esc rewind · ^p command palette · alt+a agent hub · ^o toggle tool output",
      "pgup/pgdn scroll · ^c quit · @ completes a file · ← at the start of the prompt lists past sessions",
      "",
      "Scroll: the wheel scrolls this transcript · hold shift to select text with the mouse instead",
      "",
      "Images: cmd+v attaches what is on the clipboard · ^v does too, without the terminal in the way",
      "",
      'shift+enter needs a terminal that reports it — in VS Code bind it to send "\\\\u001b\\r".',
    ].join("\n");
  }
}
