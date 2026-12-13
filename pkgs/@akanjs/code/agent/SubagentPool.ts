import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Workspace } from "@akanjs/devkit/commandDecorators";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import {
  type CodeAgentEventBody,
  type CodeAgentInputOrigin,
  type CodeAgentProfile,
  type CodeAgentSubagent,
  type CodeAgentTask,
  type CodeAgentTaskStatus,
  type CodeAgentTaskStopReason,
  codeAgentReadOnlyBuiltins,
} from "akanjs/common";
import { Type } from "typebox";
import type { AkanToolCatalog } from "../tools/AkanToolPack";
import type { CodeAgentModelRef } from "./akanCodeModel";
import type { CodeAgent, CodeAgentFolder } from "./CodeAgent";
import { SubagentCatalog, type SubagentCategory } from "./SubagentCatalog";
import { WorktreeManager } from "./WorktreeManager";

export type SubagentTaskEvent = Extract<CodeAgentEventBody, { type: "task_start" | "task_end" | "tasks" }>;

/** What a root session gives its pool so a task can outlive the turn that started it. */
export interface SubagentBackground {
  /** Where the task list is kept between runs of the process; `null` on a session that keeps no file. */
  file: () => string | null;
  onEvent: (event: SubagentTaskEvent) => void;
  /** Hands the main session an input of its own, which opens a turn when it is idle. */
  onWake: (origin: CodeAgentInputOrigin, text: string) => void;
  /** Tells the main session something at its next turn without opening one. */
  onNote: (text: string) => void;
}

export interface SubagentPoolOptions {
  workspace: Workspace | CodeAgentFolder;
  cwd: string;
  parent: CodeAgentProfile;
  /** The parent's model, read when a task starts: a child runs on the model the parent runs on now. */
  model?: () => CodeAgentModelRef | undefined;
  authorizedProviders?: () => ReadonlySet<string>;
  allowedProviders?: string[];
  allowedCommands?: () => string[];
  catalog?: AkanToolCatalog;
  depth: number;
  /** What the tree above this pool has spent and has running; a root pool starts its own. */
  spend?: SubagentSpend;
  onNotice?: (message: string) => void;
  /** The running children, whole, for a host that draws them as a rail beside the prompt. */
  onAgents?: (agents: CodeAgentSubagent[]) => void;
  background?: SubagentBackground;
}

/** One object shared down a sub-agent tree, so a single token budget and a single concurrency limit bound it. */
export interface SubagentSpend {
  tokens: number;
  running: number;
}

interface BackgroundTask {
  task: CodeAgentTask;
  status: "running" | CodeAgentTaskStatus;
  agent?: CodeAgent;
  /** What the agent had spent when its last run was counted, so a resumed task is billed for the difference. */
  counted: number;
  stopReason?: CodeAgentTaskStopReason;
  /** Whether the main session still has to be told of the stop: it was not the one that asked for it. */
  untold?: boolean;
  settled: Promise<void>;
}

interface StoredTasks {
  next: number;
  tasks: (CodeAgentTask & { status: BackgroundTask["status"] })[];
}

const maxResultChars = 8_000;

// Children are re-reported every second: their token counts climb between start and finish.
const tickMs = 1_000;

export type SubagentKind = keyof typeof SubagentPool.kinds;

// Only a child's answer crosses back, never its transcript. Depth, concurrency and token ceilings are checked
// before a child exists, because an unbounded recursive `task` is a fork bomb that bills per token.
export class SubagentPool {
  static readonly kinds = {
    explore: {
      readOnly: true,
      desc: "reads, searches and reports back. It cannot write a file or run a command.",
    },
    code: {
      readOnly: false,
      desc: "makes the change itself, with the same tools as this session.",
    },
  } as const;

  // A writer works unwatched on the parent's checkout, so it has to be asked for by name, never defaulted.
  static readonly defaultKind: SubagentKind = "explore";

  readonly #options: SubagentPoolOptions;
  readonly #children = new Map<
    string,
    { kind: SubagentKind; description: string; startedAt: number; agent?: { tokensUsed: number } }
  >();
  readonly #spend: SubagentSpend;
  readonly #tasks = new Map<string, BackgroundTask>();
  readonly #worktrees: WorktreeManager;
  #nextTask = 0;
  #ticker: ReturnType<typeof setInterval> | null = null;

  private constructor(options: SubagentPoolOptions) {
    this.#options = options;
    this.#spend = options.spend ?? { tokens: 0, running: 0 };
    this.#worktrees = new WorktreeManager(options.workspace.workspaceRoot);
  }

  static create(options: SubagentPoolOptions): SubagentPool | undefined {
    if (!options.parent.tools.subagent) return undefined;
    if (options.depth >= options.parent.tools.subagent.maxDepth) return undefined;
    return new SubagentPool(options);
  }

  /** The pool as the extension that registers its tools, for a caller that never stops or lists a task itself. */
  static extensionFor(options: SubagentPoolOptions): InlineExtension | undefined {
    return SubagentPool.create(options)?.extension();
  }

  static readonly toolName = "task";
  static readonly backgroundToolNames = ["task_stop", "task_message", "task_list"];
  static readonly tellMainTool = "tell_main";
  /** Finished tasks whose agent is kept so a later `task_message` can resume it with what it read. */
  static readonly keptAgents = 8;
  static readonly storedTasks = 50;

  extension(): InlineExtension {
    return { name: "akan-subagent", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  /** Names the session's allowlist has to carry. A task that outlives its turn needs a root session to wake. */
  get toolNames() {
    return [SubagentPool.toolName, ...(this.#options.background ? SubagentPool.backgroundToolNames : [])];
  }

  /** The background tasks running now. */
  running(): CodeAgentTask[] {
    return [...this.#tasks.values()]
      .filter((entry) => entry.status === "running")
      .map((entry) => this.#snapshot(entry));
  }

  /** Stops one running task and resolves once it has ended; `undefined` when no such task is running. */
  async stop(taskId: string, reason: CodeAgentTaskStopReason, { tell = false }: { tell?: boolean } = {}) {
    const entry = this.#tasks.get(taskId);
    if (entry?.status !== "running") return undefined;
    if (!entry.stopReason) entry.untold = tell;
    entry.stopReason ??= reason;
    void entry.agent?.abort().catch(() => {});
    await entry.settled;
    return this.#snapshot(entry);
  }

  async stopAll(reason: CodeAgentTaskStopReason) {
    const stopped = await Promise.all(
      this.running().map(async (task) => await this.stop(task.taskId, reason, { tell: true })),
    );
    return stopped.filter((task) => !!task).map((task) => task.taskId);
  }

  /** Resolves once no background task is running, a task resumed meanwhile included. */
  async settled() {
    for (;;) {
      const running = [...this.#tasks.values()].filter((entry) => entry.status === "running");
      if (!running.length) return;
      await Promise.all(running.map(async (entry) => await entry.settled));
    }
  }

  /**
   * Reads the task list a previous run of the process left. A task it left running died with that process: it is
   * returned as stopped, and its agent is gone, so it can be listed but not resumed.
   */
  restore(): CodeAgentTask[] {
    const file = this.#options.background?.file();
    if (!file || !existsSync(file)) return [];
    // A file, so it may be cut short or from another version: nothing in it is taken as present.
    let stored: Partial<StoredTasks>;
    try {
      stored = JSON.parse(readFileSync(file, "utf8")) as Partial<StoredTasks>;
    } catch {
      return [];
    }
    const unfinished: CodeAgentTask[] = [];
    for (const { status, ...task } of stored.tasks ?? []) {
      const died = status === "running";
      this.#tasks.set(task.taskId, {
        task,
        status: died ? "stopped" : status,
        counted: 0,
        ...(died ? { stopReason: "unfinished_at_resume" as const } : {}),
        settled: Promise.resolve(),
      });
      if (died) unfinished.push(task);
    }
    this.#nextTask = Math.max(this.#nextTask, stored.next ?? 0);
    if (unfinished.length) this.#save();
    return unfinished;
  }

  dispose() {
    this.#worktrees.disposeAll();
    for (const entry of this.#tasks.values()) {
      if (entry.status !== "running") {
        entry.agent?.dispose();
        continue;
      }
      entry.stopReason ??= "shutdown";
      void entry.agent?.abort().catch(() => {});
    }
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: SubagentPool.toolName,
      label: "Task",
      description:
        "Run a focused sub-agent on one self-contained question and get back its answer. Use it for searching and reading that would otherwise fill this conversation — the sub-agent's own reading does not come back, only its answer. Give it everything it needs: it cannot see this conversation.",
      promptSnippet: "task: run a sub-agent on one self-contained question and get back only its answer",
      parameters: Type.Object({
        description: Type.String({ description: "Three to five words naming the task, for the activity log." }),
        prompt: Type.String({
          description: "The complete instruction. The sub-agent sees nothing of this conversation.",
        }),
        type: Type.Optional(
          Type.Union(
            Object.entries(SubagentPool.kinds).map(([kind, spec]) => Type.Literal(kind, { description: spec.desc })),
            { description: `What the sub-agent may do. Defaults to ${SubagentPool.defaultKind}.` },
          ),
        ),
        category: Type.Optional(
          Type.Union(
            (["quick", "explore", "deep", "visual", "review"] as const).map((cat) =>
              Type.Literal(cat, { description: SubagentCatalog.categories[cat].description }),
            ),
            { description: "Task category for automatic model routing." },
          ),
        ),
        agent: Type.Optional(
          Type.String({ description: "Optional custom sub-agent name defined in .akan/code/agents/*.md." }),
        ),
        isolation: Type.Optional(
          Type.Union([Type.Literal("inherit"), Type.Literal("worktree")], {
            description: "Set 'worktree' to run a code sub-agent inside an isolated git worktree.",
          }),
        ),
        ...(this.#options.background
          ? {
              background: Type.Optional(
                Type.Boolean({
                  description:
                    "true returns at once with a task id and lets the sub-agent keep working after this turn ends. Its report arrives later as a new message, so do not wait for it or poll: end the turn or do other work.",
                }),
              ),
            }
          : {}),
      }),
      execute: async (id, params, signal) => {
        const custom = params.agent
          ? SubagentCatalog.discoverAgents(this.#options.workspace.workspaceRoot).find((a) => a.name === params.agent)
          : undefined;
        const category = params.category ?? custom?.category;
        const kind = (params.type ??
          (custom?.readOnly || (category && SubagentCatalog.categories[category].readOnly)
            ? "explore"
            : category || custom
              ? "code"
              : SubagentPool.defaultKind)) as SubagentKind;
        const refusal = this.#refuse();
        if (refusal) return { content: [{ type: "text", text: refusal }], details: undefined, isError: true };
        const spawnOpts = {
          ...(category ? { category } : {}),
          ...(custom ? { customModel: custom.model, appendPrompt: custom.systemPrompt } : {}),
          ...(params.isolation === "worktree" ? { worktreeId: id } : {}),
        };
        if (this.#options.background && (params as { background?: boolean }).background) {
          const task = this.#start(kind, params.description, params.prompt, spawnOpts);
          return {
            content: [
              {
                type: "text",
                text: `Started background task ${task.taskId}. Its report will arrive as a new message when it finishes. Do not wait for it.`,
              },
            ],
            details: undefined,
          };
        }
        this.#spend.running += 1;
        this.#children.set(id, { kind, description: params.description, startedAt: Date.now() });
        this.#report();
        this.#options.onNotice?.(`${kind} sub-agent · ${params.description}`);
        try {
          const text = await this.#run(id, kind, params.prompt, signal, spawnOpts);
          return { content: [{ type: "text", text }], details: undefined };
        } finally {
          this.#spend.running -= 1;
          this.#children.delete(id);
          this.#report();
        }
      },
    });
    if (this.#options.background) this.#registerBackground(pi);
  }

  #registerBackground(pi: ExtensionAPI) {
    const text = (value: string, isError = false) => ({
      content: [{ type: "text" as const, text: value }],
      details: undefined,
      ...(isError ? { isError: true } : {}),
    });
    const taskId = Type.String({ description: "The task id the background task was started with, e.g. task-1." });
    pi.registerTool({
      name: "task_stop",
      label: "Stop task",
      description: "Stop one running background task. The others keep running. Its work so far is not reported.",
      promptSnippet: "task_stop: stop one running background task",
      parameters: Type.Object({ taskId }),
      execute: async (_id, params) => {
        const stopped = await this.stop(params.taskId, "task_stop");
        if (stopped) return text(`Stopped ${stopped.taskId}.`);
        return text(`${params.taskId} is not running. ${this.#render()}`, true);
      },
    });
    pi.registerTool({
      name: "task_message",
      label: "Message task",
      description:
        "Send a message to a background task. A running task reads it between its own tool calls and answers in a new message to you, so end the turn instead of waiting. A finished task is started again with what it already read, and reports again when done.",
      promptSnippet: "task_message: ask a running background task, or give a finished one a follow-up",
      parameters: Type.Object({
        taskId,
        message: Type.String({ description: "What the task should answer or do next." }),
      }),
      execute: async (_id, params) => {
        const result = await this.#message(params.taskId, params.message);
        return text(result.text, !result.ok);
      },
    });
    pi.registerTool({
      name: "task_list",
      label: "List tasks",
      description: "List this session's background tasks, running and ended, with their ids.",
      promptSnippet: "task_list: this session's background tasks",
      parameters: Type.Object({}),
      execute: async () => text(this.#render()),
    });
  }

  #render() {
    if (!this.#tasks.size) return "This session has no background task.";
    return [...this.#tasks.values()]
      .map((entry) => {
        const { taskId, kind, description } = entry.task;
        const state = entry.status === "stopped" && entry.stopReason ? `stopped (${entry.stopReason})` : entry.status;
        return `${taskId} — ${state} — ${kind} · ${description}`;
      })
      .join("\n");
  }

  #snapshot(entry: BackgroundTask): CodeAgentTask {
    return { ...entry.task, tokens: entry.agent ? entry.agent.tokensUsed : entry.task.tokens };
  }

  #start(
    kind: SubagentKind,
    description: string,
    prompt: string,
    spawnOpts?: {
      category?: SubagentCategory;
      customModel?: CodeAgentModelRef;
      appendPrompt?: string;
      worktreeId?: string;
    },
  ) {
    this.#nextTask += 1;
    const entry: BackgroundTask = {
      task: { taskId: `task-${this.#nextTask}`, kind, description, startedAt: Date.now(), run: 0, tokens: 0 },
      status: "running",
      counted: 0,
      settled: Promise.resolve(),
    };
    this.#tasks.set(entry.task.taskId, entry);
    this.#launch(entry, prompt, spawnOpts);
    return entry.task;
  }

  #launch(
    entry: BackgroundTask,
    prompt: string,
    spawnOpts?: {
      category?: SubagentCategory;
      customModel?: CodeAgentModelRef;
      appendPrompt?: string;
      worktreeId?: string;
    },
  ) {
    entry.task.run += 1;
    entry.status = "running";
    delete entry.stopReason;
    delete entry.untold;
    this.#spend.running += 1;
    this.#announce({ type: "task_start", task: this.#snapshot(entry) });
    entry.settled = this.#drive(entry, prompt, spawnOpts);
  }

  async #drive(
    entry: BackgroundTask,
    prompt: string,
    spawnOpts?: {
      category?: SubagentCategory;
      customModel?: CodeAgentModelRef;
      appendPrompt?: string;
      worktreeId?: string;
    },
  ) {
    const kind = entry.task.kind as SubagentKind;
    let status: CodeAgentTaskStatus = "failed";
    let report = "";
    try {
      entry.agent ??= await this.#spawn(kind, entry, spawnOpts);
      if (!entry.stopReason) {
        const result = await SubagentPool.#ask(entry.agent, prompt, () => !!entry.stopReason);
        report = result.answer;
        status = result.failed ? "failed" : "finished";
      }
    } catch (error: unknown) {
      report = error instanceof Error ? error.message : String(error);
    } finally {
      if (spawnOpts?.worktreeId) {
        const diff = this.#worktrees.diff(spawnOpts.worktreeId);
        if (diff) report = `${report}\n\n[worktree diff]\n${diff}`;
        this.#worktrees.remove(spawnOpts.worktreeId);
        entry.agent?.dispose();
        entry.agent = undefined;
      }
    }
    if (entry.stopReason) status = "stopped";
    const spent = entry.agent?.tokensUsed ?? 0;
    this.#spend.tokens += spent - entry.counted;
    entry.counted = spent;
    entry.task.tokens = spent;
    this.#spend.running -= 1;
    entry.status = status;
    report = report.length > maxResultChars ? `${report.slice(0, maxResultChars)}\n…(truncated)` : report;
    this.#evict();
    const task = this.#snapshot(entry);
    const reason = status === "stopped" ? entry.stopReason : undefined;
    this.#announce({ type: "task_end", task, status, ...(reason ? { reason } : {}), report });
    const name = `Background task ${task.taskId} (${task.kind} · ${task.description})`;
    const background = this.#options.background;
    if (status !== "stopped")
      background?.onWake(
        { kind: "task_end", taskId: task.taskId },
        `${name} ${status}. Its report:\n\n${report || "(no answer)"}`,
      );
    // The main session reads a stop it asked for in the tool's answer, and a process that is ending tells nobody.
    else if (entry.untold)
      background?.onNote(
        `${name} was stopped by the user or by the app before it finished. Do not start it again unless asked.`,
      );
  }

  #announce(event: SubagentTaskEvent) {
    const background = this.#options.background;
    if (!background) return;
    background.onEvent(event);
    background.onEvent({ type: "tasks", tasks: this.running() });
    this.#save();
  }

  // A kept agent holds its whole conversation in memory, so only the latest few can still be resumed.
  #evict() {
    const kept = [...this.#tasks.values()].filter((entry) => entry.status !== "running" && entry.agent);
    for (const entry of kept.slice(0, Math.max(0, kept.length - SubagentPool.keptAgents))) {
      entry.agent?.dispose();
      delete entry.agent;
    }
  }

  #save() {
    const file = this.#options.background?.file();
    if (!file) return;
    const entries = [...this.#tasks.values()];
    const ended = entries.filter((entry) => entry.status !== "running").slice(-SubagentPool.storedTasks);
    const stored: StoredTasks = {
      next: this.#nextTask,
      tasks: entries
        .filter((entry) => entry.status === "running" || ended.includes(entry))
        .map((entry) => ({ ...this.#snapshot(entry), status: entry.status })),
    };
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(stored));
    } catch {
      // A list that cannot be written costs only the "died unfinished" report of a later resume.
    }
  }

  async #message(taskId: string, message: string): Promise<{ ok: boolean; text: string }> {
    const entry = this.#tasks.get(taskId);
    if (!entry) return { ok: false, text: `No background task ${taskId}. ${this.#render()}` };
    if (entry.status === "running") {
      // Before its turn is live the message would run as a prompt of its own, ahead of the task it is about.
      if (!entry.agent?.isStreaming)
        return { ok: false, text: `${taskId} is still starting. Send the message again in a moment.` };
      await entry.agent.steer(
        `Message from the main session:\n${message}\n\nAnswer it with the ${SubagentPool.tellMainTool} tool, then carry on with your task.`,
      );
      return { ok: true, text: `Delivered to ${taskId}. Its answer will arrive as a new message.` };
    }
    if (!entry.agent)
      return {
        ok: false,
        text: `${taskId} ended and is no longer in memory, so it cannot be resumed. Start a new task and tell it what this one was doing.`,
      };
    const refusal = this.#refuse();
    if (refusal) return { ok: false, text: refusal };
    this.#launch(entry, message);
    return { ok: true, text: `Resumed ${taskId}. Its report will arrive as a new message when it finishes.` };
  }

  #refuse() {
    const budget = this.#options.parent.tools.subagent;
    if (!budget) return "Sub-agents are disabled by this profile.";
    // Refused, never queued: every ancestor keeps its slot while it waits on its child, so a queued child deadlocks.
    if (this.#spend.running >= budget.maxConcurrent)
      return `Too many sub-agents are already running (limit ${budget.maxConcurrent} at once, counted across the whole task tree). ${this.#children.size ? "Wait for one of yours to finish, or do" : "Do"} this part yourself.`;
    // A budget of zero is no ceiling: a host that bills by its own meter turns this one off.
    if (budget.budget > 0 && this.#spend.tokens >= budget.budget)
      return `The sub-agent token budget (${budget.budget}) is spent. Do the rest of this work yourself.`;
    return undefined;
  }

  /** The parent profile narrowed, never widened: no session file, no `AGENTS.md`, nobody to ask; skills stay. */
  static childOf(parent: CodeAgentProfile, kind: SubagentKind): CodeAgentProfile {
    const budget = parent.tools.subagent;
    return {
      ...parent,
      name: `${parent.name}:${kind}`,
      tools: {
        ...parent.tools,
        // Filtered, not replaced: a child of a read-only session must never gain a write tool.
        builtin: SubagentPool.kinds[kind].readOnly
          ? parent.tools.builtin.filter((tool) => codeAgentReadOnlyBuiltins.includes(tool))
          : parent.tools.builtin,
        subagent: budget ? { ...budget, maxDepth: budget.maxDepth } : false,
      },
      session: { store: "memory", crossSession: false },
      ui: { canPrompt: false },
      context: { projectFiles: false, skills: parent.context.skills },
    };
  }

  // One ticker per pool, unref'd: a child left registered is a bug that must not hold the process open.
  #report() {
    const onAgents = this.#options.onAgents;
    if (!onAgents) return;
    onAgents(
      [...this.#children].map(([id, child]) => ({
        id,
        kind: child.kind,
        description: child.description,
        startedAt: child.startedAt,
        tokens: child.agent?.tokensUsed ?? 0,
      })),
    );
    if (this.#children.size && !this.#ticker) {
      this.#ticker = setInterval(() => this.#report(), tickMs);
      this.#ticker.unref?.();
    } else if (!this.#children.size && this.#ticker) {
      clearInterval(this.#ticker);
      this.#ticker = null;
    }
  }

  async #spawn(
    kind: SubagentKind,
    background?: BackgroundTask,
    spawnOpts?: {
      category?: SubagentCategory;
      customModel?: CodeAgentModelRef;
      appendPrompt?: string;
      worktreeId?: string;
    },
  ) {
    const { CodeAgent } = await import("./CodeAgent");
    const parentModel = this.#options.model?.();
    const rawProviders = this.#options.authorizedProviders?.() ?? new Set<string>();
    const allowlist = this.#options.allowedProviders;
    const providers = allowlist?.length
      ? new Set([...rawProviders].filter((p) => allowlist.includes(p)))
      : rawProviders;
    const fallbackParent =
      allowlist?.length && parentModel && !allowlist.includes(parentModel.provider) ? undefined : parentModel;
    const rawCustom = spawnOpts?.customModel;
    const customAllowed =
      rawCustom && (!allowlist?.length || allowlist.includes(rawCustom.provider)) ? rawCustom : undefined;
    const model =
      customAllowed ??
      (spawnOpts?.category
        ? SubagentCatalog.resolveCategoryModel(spawnOpts.category, providers, fallbackParent)
        : fallbackParent);
    const allowedCommands = this.#options.allowedCommands?.();
    let cwd = this.#options.cwd;
    if (spawnOpts?.worktreeId) cwd = this.#worktrees.create(spawnOpts.worktreeId).dir;
    const childProfile = SubagentPool.childOf(this.#options.parent, kind);
    const scopedProfile =
      cwd !== this.#options.cwd ? { ...childProfile, paths: { ...childProfile.paths, root: cwd } } : childProfile;
    return await CodeAgent.create({
      workspace: this.#options.workspace,
      cwd,
      profile: scopedProfile,
      ...(model ? { model } : {}),
      ...(allowedCommands?.length ? { allowedCommands } : {}),
      ...(spawnOpts?.appendPrompt ? { systemPrompt: { append: spawnOpts.appendPrompt } } : {}),
      ...(this.#options.catalog ? { catalog: this.#options.catalog } : {}),
      apps: [],
      depth: this.#options.depth + 1,
      subagentSpend: this.#spend,
      ...(background ? { extensions: [this.#tellMain(background)], toolNames: [SubagentPool.tellMainTool] } : {}),
    });
  }

  #tellMain(entry: BackgroundTask): InlineExtension {
    return {
      name: "akan-tell-main",
      factory: (pi: ExtensionAPI) => {
        pi.registerTool({
          name: SubagentPool.tellMainTool,
          label: "Tell the main session",
          description:
            "Send a short message to the main session that started you, without ending your task. Use it to answer a message the main session sent you. Your final answer is reported by itself: do not send it with this tool.",
          promptSnippet: `${SubagentPool.tellMainTool}: answer a message from the main session without ending the task`,
          parameters: Type.Object({ message: Type.String({ description: "What the main session should read." }) }),
          execute: async (_id, params) => {
            const { taskId, description } = entry.task;
            this.#options.background?.onWake(
              { kind: "task_message", taskId },
              `Message from background task ${taskId} (${description}):\n\n${params.message}`,
            );
            return { content: [{ type: "text", text: "Delivered." }], details: undefined };
          },
        });
      },
    };
  }

  // One prompt, to the end of its turn. `failed` is a turn a model call broke, whose text is the error, not an answer.
  static async #ask(agent: CodeAgent, prompt: string, isStopped: () => boolean) {
    let answer = "";
    let failed = false;
    const off = agent.on((event) => {
      if (event.type === "message" && event.role === "assistant") answer = event.text;
      if (event.type === "turn_end" && event.stopReason === "error") {
        failed = true;
        answer = event.error?.message ?? answer;
      }
      // The engine drops an abort that lands before its run is live, so a stopped child is stopped again there.
      if (event.type === "turn_start" && isStopped()) void agent.abort();
    });
    try {
      if (!isStopped()) {
        await agent.prompt(prompt);
        await agent.waitForIdle();
      }
    } finally {
      // A stand-in agent in a test may hand back no unsubscribe.
      if (typeof off === "function") off();
    }
    return { answer, failed };
  }

  async #run(
    id: string,
    kind: SubagentKind,
    prompt: string,
    signal: AbortSignal | undefined,
    spawnOpts?: {
      category?: SubagentCategory;
      customModel?: CodeAgentModelRef;
      appendPrompt?: string;
      worktreeId?: string;
    },
  ) {
    const budget = this.#options.parent.tools.subagent;
    let agent: CodeAgent | undefined;
    let stopped = false;
    const abort = () => {
      stopped = true;
      void agent?.abort();
    };
    signal?.addEventListener("abort", abort, { once: true });
    // A listener added to an already-aborted signal never fires: this child was stopped while it was being created.
    if (signal?.aborted) stopped = true;
    let finished = false;
    try {
      agent = await this.#spawn(kind, undefined, spawnOpts);
      const running = this.#children.get(id);
      if (running) running.agent = agent;
      const { answer } = await SubagentPool.#ask(agent, prompt, () => stopped);
      finished = true;
      const diff = spawnOpts?.worktreeId ? this.#worktrees.diff(spawnOpts.worktreeId) : "";
      const combined = diff ? `${answer || "(no answer)"}\n\n[worktree diff]\n${diff}` : answer || "(no answer)";
      return combined.length > maxResultChars ? `${combined.slice(0, maxResultChars)}\n…(truncated)` : combined;
    } finally {
      signal?.removeEventListener("abort", abort);
      // Whatever the outcome: a failed or stopped child was billed too, and its own children are counted by its pool.
      const tokens = agent?.tokensUsed ?? 0;
      this.#spend.tokens += tokens;
      const outcome = stopped ? "stopped" : finished ? "finished" : "failed";
      const ceiling = budget ? budget.budget : 0;
      this.#options.onNotice?.(
        `${kind} sub-agent ${outcome}, ${tokens} tokens (${this.#spend.tokens}${ceiling ? ` of ${ceiling}` : ""} spent)`,
      );
      agent?.dispose();
      if (spawnOpts?.worktreeId) this.#worktrees.remove(spawnOpts.worktreeId);
    }
  }
}
