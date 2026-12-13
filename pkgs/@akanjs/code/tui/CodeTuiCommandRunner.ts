import { writeFileSync } from "node:fs";
import path from "node:path";
import type { CodeAgentEffort, CodeTranscript } from "akanjs/common";
import { AkanMemory } from "../agent/AkanMemory";
import type { CodeAgent } from "../agent/CodeAgent";
import { CodeApprovalCache } from "../agent/CodePolicyEngine";
import type { CodeSnapshotStore } from "../agent/CodeSnapshotStore";
import { SubagentPool } from "../agent/SubagentPool";
import { WorkspaceTrust } from "../agent/WorkspaceTrust";
import { McpServerConfig } from "../tools/McpServerConfig";
import { McpSignIn } from "../tools/McpSignIn";
import { McpTokenStore } from "../tools/McpTokenStore";
import type { CodeTuiExit } from "./CodeTui";
import { CodeTuiAutoCompact } from "./CodeTuiAutoCompact";
import { CodeTuiCommands } from "./CodeTuiCommands";
import { CodeTuiCustomCommands } from "./CodeTuiCustomCommands";
import { CodeTuiMcp } from "./CodeTuiMcp";
import { CodeTuiModels } from "./CodeTuiModels";
import type { CodeTuiOverlay } from "./CodeTuiOverlay";

interface CodeTuiCommandRunnerHost {
  say: (text: string) => void;
  fail: (error: unknown) => void;
  leave: (exit: CodeTuiExit) => void;
  openBrowser: (url: string) => void;
  costUsd?: () => number;
  snapshots?: () => CodeSnapshotStore;
  runCommand?: (line: string) => void;
}

export class CodeTuiCommandRunner {
  readonly #agent: CodeAgent;
  readonly #transcript: CodeTranscript;
  readonly #overlay: CodeTuiOverlay;
  readonly #host: CodeTuiCommandRunnerHost;

  constructor(agent: CodeAgent, transcript: CodeTranscript, overlay: CodeTuiOverlay, host: CodeTuiCommandRunnerHost) {
    this.#agent = agent;
    this.#transcript = transcript;
    this.#overlay = overlay;
    this.#host = host;
  }

  fork(argument: string) {
    if (!this.#transcript.parts.some((part) => part.kind === "user"))
      return this.#overlay.open("fork", "Nothing has been said in this session yet, so a fork of it is a new session.");
    const from = this.#transcript.info?.sessionId ?? "";
    try {
      const forked = this.#agent.fork(argument.trim() || undefined);
      this.#host.leave({ id: forked.id, notice: `forked — the original is akan code --resume ${from}` });
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }

  agentList() {
    const budget = this.#agent.profile.tools.subagent;
    if (!budget) return "Sub-agents are off in this profile.";
    const column = Math.max(...Object.keys(SubagentPool.kinds).map((kind) => kind.length)) + 2;
    const kinds = Object.entries(SubagentPool.kinds).map(([kind, spec]) => `${kind.padEnd(column)}${spec.desc}`);
    return [
      ...kinds,
      "",
      `At most ${budget.maxConcurrent} at once, ${budget.maxDepth} deep, ${budget.budget} tokens for the whole tree.`,
      "",
      "Ask for one in a sentence — the model calls the tool. Its reading never enters this conversation.",
    ].join("\n");
  }

  mcp(argument: string) {
    const words = argument.split(" ").filter(Boolean);
    const local = words.includes("--local");
    const [verb, name, ...rest] = words.filter((word) => word !== "--local");
    const root = this.#agent.workspaceRoot;
    if (!verb) return this.#overlay.open("mcp", CodeTuiMcp.list(this.#mcpView()));
    if (verb === "reload") return this.#reload("reconnected the MCP servers");
    if (verb === "login" || verb === "logout") return this.#mcpAuth(verb, name);
    if (verb !== "add" && verb !== "remove") {
      const status = this.#agent.mcpServers().find((entry) => entry.name === verb);
      if (status) return this.#overlay.open(`mcp · ${verb}`, CodeTuiMcp.tools(status));
      return this.#overlay.open("mcp", [`There is no /mcp ${verb}.`, "", ...CodeTuiMcp.usage].join("\n"));
    }
    if (!name) return this.#overlay.open("mcp", [`Usage:`, "", ...CodeTuiMcp.usage].join("\n"));
    if (!CodeTuiMcp.namePattern.test(name))
      return this.#overlay.open("mcp", `"${name}" cannot name a server: letters, digits, dash and underscore only.`);
    try {
      if (verb === "remove") {
        const scope = WorkspaceTrust.carry(root, "mcp", () =>
          McpServerConfig.remove(root, name, local ? "workspace" : undefined),
        );
        const remaining = McpServerConfig.declared(root).find((entry) => entry.ref.name === name);
        if (!scope)
          return this.#overlay.open(
            "mcp",
            remaining
              ? `"${name}" is not declared in this repo's file; the ${remaining.scope} file declares it — /mcp remove ${name} removes it there.`
              : `No server named "${name}" is declared.`,
          );
        if (!remaining) return this.#reload(`removed ${name} from the ${scope} file`);
        return this.#reload(
          `removed ${name} from the ${scope} file — the ${remaining.scope} file still declares it, so it still applies; /mcp remove ${name} again to remove it there`,
        );
      }
      const scope = local ? "workspace" : "global";
      const ref = WorkspaceTrust.carry(root, "mcp", () => McpServerConfig.add(root, name, rest, scope));
      const where = scope === "global" ? "every repo" : "this repo";
      return this.#reload(`added ${name} · ${McpServerConfig.targetOf(ref)} · ${where}`);
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }

  allowed(argument: string) {
    if (argument === "clear") {
      const count = this.#agent.allowed.clear();
      const persisted =
        process.env.AKAN_CODE_PERSIST_APPROVALS === "1"
          ? new CodeApprovalCache().clear(this.#agent.workspaceRoot || this.#agent.profile.paths.root)
          : 0;
      return this.#host.say(
        count + persisted > 0
          ? "nothing is allowed any more · every command is asked about again"
          : "nothing was allowed",
      );
    }
    if (argument) return this.#overlay.open("allowed", "Usage: /allowed [clear]");
    this.#overlay.open("allowed", CodeTuiCommandRunner.allowedList(this.#agent.allowed.names));
  }

  static allowedList(names: string[]) {
    const always =
      "A networking command, a push or publish, rm and a command that runs another (sudo, xargs, sh …) are asked about every time.";
    if (!names.length)
      return [
        "Nothing is allowed for this session yet.",
        "",
        "Answer a at an approval to stop being asked about that command until the session ends.",
        always,
      ].join("\n");
    return [
      ...names,
      "",
      "These run without asking until this session ends. /allowed clear forgets them.",
      always,
    ].join("\n");
  }

  // Sign-in is not awaited: it waits minutes on a person in the browser, and would freeze the prompt meanwhile.
  #mcpAuth(verb: "login" | "logout", name: string | undefined) {
    const root = this.#agent.workspaceRoot;
    if (!name) return this.#overlay.open("mcp", [`Usage: /mcp ${verb} <name>`, "", ...CodeTuiMcp.usage].join("\n"));
    const ref = McpServerConfig.read(root).find((entry) => entry.name === name);
    if (verb === "logout") {
      if (!McpTokenStore.clear(ref ?? { name })) return this.#overlay.open("mcp", `"${name}" is not signed in.`);
      return this.#reload(`signed out of ${name}`);
    }
    if (!ref) return this.#overlay.open("mcp", `No server named "${name}" is declared.`);
    this.#host.say(`signing in to ${name} — finish in the browser`);
    void McpSignIn.run(ref, { open: this.#host.openBrowser, onNotice: (message) => this.#host.say(message) })
      .then(() => this.#reload(`signed in to ${name}`))
      .catch((error: unknown) => this.#host.fail(error));
  }

  #mcpView() {
    const root = this.#agent.workspaceRoot;
    const problem = McpServerConfig.problem(root);
    return {
      status: this.#agent.mcpServers(),
      declared: McpServerConfig.declared(root),
      files: McpServerConfig.files(root),
      workspaceApproved: WorkspaceTrust.isTrusted(root, "mcp"),
      ...(problem ? { problem } : {}),
    };
  }

  // The engine binds its tool registry at construction, so a reload rebuilds the agent around this session.
  #reload(notice: string) {
    const id = this.#transcript.info?.sessionId;
    if (!id || !this.#agent.sessions().some((entry) => entry.id === id))
      return this.#overlay.open(
        "mcp",
        "This session is not on disk yet, so there is nothing to reopen. Say something first, or start a new `akan code`.",
      );
    this.#host.leave({ id, notice });
  }

  static peerList(peers: { id: string; name: string; cwd: string }[]) {
    if (!peers.length) return "No other akan code session is running in this workspace.";
    const column = Math.max(...peers.map((peer) => peer.name.length)) + 2;
    const rows = peers.map((peer) => `${peer.name.padEnd(column)}${peer.id.slice(0, 8)}  ${peer.cwd}`);
    return [...rows, "", "/msg <peer> <text> hands one of them a message."].join("\n");
  }

  message(argument: string) {
    const [target, ...rest] = argument.split(" ");
    const text = rest.join(" ").trim();
    if (!target || !text)
      return this.#overlay.open(
        "msg",
        `Usage: /msg <peer> <text>\n\n${CodeTuiCommandRunner.peerList(this.#agent.peers())}`,
      );
    try {
      const peer = this.#agent.send(target, text);
      this.#host.say(`sent to ${peer.name}`);
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }

  setEffort(argument: string) {
    const levels = this.#agent.efforts();
    if (!levels.length)
      return this.#overlay.open("effort", "This model does no reasoning, so it has no effort to set.");
    const wanted = argument.trim().toLowerCase();
    if (!wanted) {
      const current = this.#transcript.info?.effort;
      return this.#overlay.openPicker(
        `effort · ${levels.join(" · ")}`,
        levels.map((level) => ({
          key: level,
          label: level,
          ...(level === current ? { detail: "current" } : {}),
        })),
        (picked) => this.setEffort(picked),
        current,
      );
    }
    if (!levels.includes(wanted as CodeAgentEffort))
      return this.#overlay.open(
        "effort",
        `Usage: /effort <level>\n\nnow: ${this.#transcript.info?.effort ?? "unknown"}\n${levels.join(" · ")}`,
      );
    try {
      this.#agent.setEffort(wanted as CodeAgentEffort);
      // The engine clamps to what the provider serves, so the frame that came back is what actually took.
      this.#host.say(`effort ${this.#transcript.info?.effort ?? wanted}`);
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }

  setAutoCompact(argument: string) {
    const percent = CodeTuiAutoCompact.parse(argument);
    if (percent === undefined)
      return this.#overlay.open("autocompact", CodeTuiAutoCompact.usage(this.#transcript.info));
    try {
      this.#agent.setAutoCompactAt(percent);
      this.#host.say(CodeTuiAutoCompact.describe(this.#transcript.info));
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }

  setModel(argument: string) {
    const wanted = argument.trim();
    const [provider, ...rest] = wanted.split("/");
    if (provider && rest.length)
      return void this.#agent
        .setModel({ provider, id: rest.join("/") })
        .catch((error: unknown) => this.#host.fail(error));
    const catalogue = this.#agent.catalogue();
    if (wanted === "providers") return this.#overlay.open("model · providers", CodeTuiModels.providers(catalogue));
    if (!provider) {
      const items = catalogue
        .filter((entry) => entry.authorized)
        .flatMap((entry) =>
          entry.models.map((model) => ({
            key: `${entry.id}/${model.id}`,
            label: `${entry.id}/${model.id}`,
            detail: [
              model.name,
              model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k` : "",
              model.current ? "current" : "",
            ]
              .filter(Boolean)
              .join(" · "),
          })),
        );
      if (items.length) {
        const current = items.find((item) => item.detail.includes("current"))?.key;
        return this.#overlay.openPicker("model · enter to switch", items, (key) => this.setModel(key), current);
      }
      return this.#overlay.open("model", CodeTuiModels.list(catalogue));
    }
    const listing = CodeTuiModels.ofProvider(catalogue, provider);
    if (listing) return this.#overlay.open(`model · ${provider}`, listing);
    return this.#overlay.open(
      "model",
      [`There is no provider called "${provider}".`, "", ...CodeTuiModels.usage].join("\n"),
    );
  }

  palette() {
    const builtins = CodeTuiCommands.all.map((command) => ({
      key: `/${command.name}`,
      label: `/${command.name}${command.arg ? ` ${command.arg}` : ""}`,
      detail: command.desc,
    }));
    const root = this.#agent.workspaceRoot || this.#agent.profile.paths.root;
    const seen = new Set(CodeTuiCommands.all.map((c) => c.name));
    const customs = CodeTuiCustomCommands.discover(root)
      .filter((c) => !seen.has(c.name))
      .map((c) => ({
        key: `/${c.name}`,
        label: `/${c.name}`,
        detail: `[${c.source}] ${c.description}`,
      }));
    this.#overlay.openPicker("command palette · enter to run", [...builtins, ...customs], (line) =>
      this.#host.runCommand?.(line),
    );
  }

  memory(argument: string) {
    const root = this.#agent.workspaceRoot || this.#agent.profile.paths.root;
    const mem = new AkanMemory(root);
    const [sub, id] = argument.trim().split(/\s+/);
    if (!sub || sub === "list") {
      const items = mem.listInbox();
      if (!items.length) return this.#overlay.open("memory inbox", "No staged memory proposals.");
      return this.#overlay.open(
        "memory inbox",
        [
          ...items.map((p) => `- ${p.id} [${p.scope}] ${p.topic}\n  ${p.content.slice(0, 140)}`),
          "",
          "Run `/memory apply <id>` to promote to persistent memory, or `/memory reject <id>` to discard.",
        ].join("\n"),
      );
    }
    if (!id) return this.#host.say(`usage: /memory ${sub} <id>`);
    if (sub === "apply") return this.#host.say(mem.applyInbox(id));
    if (sub === "reject") return this.#host.say(mem.rejectInbox(id));
    return this.#host.say("usage: /memory [list|apply <id>|reject <id>]");
  }

  diff(argument: string) {
    const store = this.#host.snapshots?.();
    const patch = store?.diff(argument.trim() || undefined) ?? "";
    this.#overlay.openDiff("diff", patch);
  }

  undo() {
    const store = this.#host.snapshots?.();
    const result = store?.stageRevert();
    if (!result) return this.#host.say("no checkpoint to undo yet");
    this.#host.say(
      `undid to ${result.checkpointId} (${result.restored.length} restored, ${result.deleted.length} removed) · /redo restores`,
    );
  }

  redo() {
    const store = this.#host.snapshots?.();
    const result = store?.redo();
    if (!result) return this.#host.say("nothing to redo");
    this.#host.say(`redid (${result.restored.length} restored, ${result.deleted.length} removed)`);
  }

  rewind(argument: string) {
    const store = this.#host.snapshots?.();
    const snapshots = store?.list ?? [];
    if (!snapshots.length) return this.#host.say("no checkpoints recorded in this session yet");
    const wanted = argument.trim();
    if (wanted) {
      const result = store?.stageRevert(wanted);
      if (!result) return this.#host.say(`no checkpoint named "${wanted}"`);
      return this.#host.say(
        `rewound to ${result.checkpointId} (${result.restored.length} restored, ${result.deleted.length} removed) · /redo restores`,
      );
    }
    this.#overlay.openPicker(
      `checkpoints · ${snapshots.length}`,
      [...snapshots].reverse().map((snap) => ({
        key: snap.id,
        label: snap.id,
        detail: snap.label,
      })),
      (id) => this.rewind(id),
    );
  }

  tasks() {
    const running = this.#agent.background?.running() ?? [];
    if (!running.length) return this.#overlay.open("tasks", "No background tasks running.");
    const rows = running.map((task) => `${task.taskId} · ${task.kind} · ${task.description} · ${task.tokens} tokens`);
    this.#overlay.open("tasks", [...rows, "", "/abort all stops every running background task."].join("\n"));
  }

  hub() {
    const running = this.#agent.background?.running() ?? [];
    if (!running.length) return this.#overlay.open("agent hub", "No running background sub-agents.");
    this.#overlay.openPicker(
      `agent hub · ${running.length} running · enter to stop`,
      running.map((task) => ({
        key: task.taskId,
        label: `${task.taskId} (${task.kind})`,
        detail: `${task.description} · ${task.tokens} tokens`,
      })),
      (taskId) => {
        void this.#agent.background
          .stop(taskId)
          .then((stopped) => this.#host.say(stopped ? `stopped ${taskId}` : `${taskId} already finished`))
          .catch((error: unknown) => this.#host.fail(error));
      },
    );
  }

  status() {
    const info = this.#transcript.info;
    const context = this.#transcript.context;
    const cost = this.#host.costUsd?.() ?? 0;
    const snapshots = this.#host.snapshots?.()?.list.length ?? 0;
    const runningTasks = this.#agent.background?.running().length ?? 0;
    const lines = [
      `Session:     ${info?.name ?? info?.sessionId ?? "unknown"} (${info?.sessionId ?? ""})`,
      `Profile:     ${info?.profile ?? "unknown"}`,
      `Model:       ${info?.model ? `${info.model.provider}/${info.model.id}` : "none"}`,
      `Effort:      ${info?.effort ?? "n/a"}`,
      `Context:     ${context ? `${context.used}${context.max ? ` / ${context.max}` : ""}` : "0"}`,
      `Cost:        $${cost.toFixed(cost < 0.01 ? 4 : 3)}`,
      `Checkpoints: ${snapshots}`,
      `Bg tasks:    ${runningTasks}`,
      `Allowed:     ${this.#agent.allowed.names.join(", ") || "(none)"}`,
    ];
    this.#overlay.open("status", lines.join("\n"));
  }

  exportTranscript(argument: string) {
    const file = path.resolve(
      this.#agent.workspaceRoot,
      argument.trim() || `akan-session-${(this.#transcript.info?.sessionId ?? "export").slice(0, 8)}.md`,
    );
    const md = this.#transcript.parts
      .map((part) => {
        if (part.kind === "user") return `## User\n\n${part.text}`;
        if (part.kind === "assistant") return `## Assistant\n\n${part.text}`;
        if (part.kind === "tool")
          return `- Tool \`${part.tool.name}\` (${part.outcome ?? "running"}): ${part.tool.title}`;
        return "";
      })
      .filter(Boolean)
      .join("\n\n");
    try {
      writeFileSync(file, `${md}\n`, "utf8");
      this.#host.say(`exported transcript to ${file}`);
    } catch (error: unknown) {
      this.#host.fail(error);
    }
  }
}
