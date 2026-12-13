import type { CodeAgent } from "../agent/CodeAgent";
import type { CodeTranscript } from "../wire";
import { CodeTuiCommandRunner } from "./CodeTuiCommandRunner";
import type { CodeTuiOverlay } from "./CodeTuiOverlay";

export interface CodeTuiCommandContext {
  agent: CodeAgent;
  transcript: CodeTranscript;
  overlay: Pick<CodeTuiOverlay, "open">;
  runner: CodeTuiCommandRunner;
  say: (text: string) => void;
  fail: (error: unknown) => void;
  quit: () => void;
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
      desc: "switch model, or list what is available",
      arg: "[<provider>/<id>]",
      run: (ctx, argument) => void ctx.runner.setModel(argument),
    },
    {
      name: "effort",
      desc: "how hard the model thinks before it answers",
      arg: "<level>",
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
    { name: "abort", desc: "stop the running turn", run: (ctx) => void ctx.agent.abort() },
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
      "esc interrupt · pgup/pgdn scroll · ^c quit",
      "@ completes a file in this repo · ← at the start of the prompt lists past sessions",
      "",
      "Scroll: the wheel scrolls this transcript · hold shift to select text with the mouse instead",
      "",
      "Images: cmd+v attaches what is on the clipboard · ^v does too, without the terminal in the way",
      "",
      'shift+enter needs a terminal that reports it — in VS Code bind it to send "\\\\u001b\\r".',
    ].join("\n");
  }
}
