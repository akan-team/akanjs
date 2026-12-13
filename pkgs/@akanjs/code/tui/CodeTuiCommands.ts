export interface CodeTuiCommand {
  name: string;
  desc: string;
  arg?: string;
}

export class CodeTuiCommands {
  static readonly all: CodeTuiCommand[] = [
    { name: "help", desc: "list these commands and the keys" },
    { name: "tools", desc: "what this session can call" },
    { name: "model", desc: "switch model, or pick from what is available", arg: "[<provider>/<id>]" },
    { name: "effort", desc: "how hard the model thinks before it answers", arg: "[<level>]" },
    { name: "thinking", desc: "show the model's reasoning, or fold it away again" },
    { name: "compact", desc: "summarise the conversation to free the window", arg: "[notes]" },
    { name: "autocompact", desc: "how full the window gets before it is summarised", arg: "[<percent>]" },
    { name: "abort", desc: "stop the running turn (add `all` for background tasks)", arg: "[all]" },
    { name: "queue", desc: "queue a follow-up prompt to run after this turn finishes", arg: "<text>" },
    { name: "clear", desc: "wipe the screen; the model keeps the conversation" },
    { name: "name", desc: "name this session", arg: "<text>" },
    { name: "fork", desc: "continue this conversation twice; the copy takes over here", arg: "[name]" },
    { name: "new", desc: "start a fresh session without leaving" },
    { name: "resume", desc: "pick a past session to reopen", arg: "[query]" },
    { name: "diff", desc: "view uncommitted changes since the last snapshot" },
    { name: "undo", desc: "revert file edits to the last checkpoint (/redo restores)" },
    { name: "redo", desc: "restore files undone by /undo or /rewind" },
    { name: "rewind", desc: "pick a checkpoint to revert file edits", arg: "[id]" },
    { name: "status", desc: "session summary, cost, context and limits" },
    { name: "stats", desc: "workspace-wide token, cache, cost and tool reliability stats" },
    { name: "tasks", desc: "list running background sub-agent tasks" },
    { name: "hub", desc: "open the interactive sub-agent hub (Alt+A)" },
    { name: "plan", desc: "enter architectural plan mode before editing", arg: "[goal]" },
    { name: "review", desc: "run an independent read-only review of current changes" },
    { name: "reload", desc: "reload this session so hooks, commands, MCP and extensions refresh" },
    { name: "memory", desc: "review, apply or discard staged persistent memory proposals", arg: "[list|apply|reject]" },
    { name: "export", desc: "write the conversation transcript to a markdown file", arg: "[path]" },
    { name: "agents", desc: "what a sub-agent may be, and what one may spend" },
    { name: "mcp", desc: "the MCP servers this session reached", arg: "[add|remove|login|reload]" },
    { name: "allowed", desc: "the commands this session runs without asking", arg: "[clear]" },
    { name: "peers", desc: "the other akan code sessions running here" },
    { name: "msg", desc: "hand a message to another session", arg: "<peer> <text>" },
    { name: "quit", desc: "leave the session" },
  ];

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
