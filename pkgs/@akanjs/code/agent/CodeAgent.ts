import { AkanCodeEnv, akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { Workspace } from "@akanjs/devkit/command";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  type InlineExtension,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { AkanCodePlugins } from "../tools/AkanCodePlugins";
import type { AkanToolCatalog } from "../tools/AkanToolPack";
import { DeepSeekWeb } from "../tools/DeepSeekWeb";
import type { PlanModePack } from "../tools/PlanModePack";
import {
  type CodeAgentAnswer,
  type CodeAgentEffort,
  type CodeAgentEvent,
  type CodeAgentEventBody,
  type CodeAgentImage,
  type CodeAgentInputOrigin,
  type CodeAgentMcpStatus,
  type CodeAgentProfile,
  type CodeAgentProviderInfo,
  type CodeAgentQuestion,
  type CodeAgentSessionInfo,
  codeAgentSessionName,
  type CodeAgentState,
} from "../wire";
import { AkanCodeCompaction } from "./AkanCodeCompaction";
import {
  akanCodeModel,
  akanCodeModelSupportsImages,
  akanCodeModelWarnings,
  type CodeAgentModelRef,
} from "./akanCodeModel";
import { AkanCodeServices, type AkanCodeSystemPrompt } from "./AkanCodeServices";
import { CodeAgentBackground } from "./CodeAgentBackground";
import { CodeAgentCallGuard } from "./CodeAgentCallGuard";
import { CodeAgentChanges } from "./CodeAgentChanges";
import { CodeAgentEventMapper } from "./CodeAgentEventMapper";
import { CodeAgentFrames } from "./CodeAgentFrames";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodeAgentInputs } from "./CodeAgentInputs";
import { CodeAgentInteraction } from "./CodeAgentInteraction";
import { CodeAgentModelChoice } from "./CodeAgentModelChoice";
import { CodeAgentPeers } from "./CodeAgentPeers";
import { CodeAgentProxy } from "./CodeAgentProxy";
import { CodeAgentSafeguards } from "./CodeAgentSafeguards";
import { CodeAgentSuspended } from "./CodeAgentSuspended";
import { CodeAgentUi } from "./CodeAgentUi";
import { CodeApprovalCache, CodePolicyEngine } from "./CodePolicyEngine";
import { CodeSessionFork } from "./CodeSessionFork";
import { CodeSessionIndex } from "./CodeSessionIndex";
import { OsSandbox } from "./OsSandbox";
import { PhotonWasm } from "./PhotonWasm";
import type { SubagentDefaults, SubagentSpend } from "./SubagentPool";

// The engine's run-mode type is not re-exported from its package entry, so the literal set is restated.
export type CodeAgentHostMode = "tui" | "rpc" | "json" | "print";

export interface CodeAgentFolder {
  workspaceRoot: string;
}

export interface CodeAgentOptions {
  workspace: Workspace | CodeAgentFolder;
  cwd?: string;
  profile: CodeAgentProfile;
  model?: CodeAgentModelRef;
  /** Percent of the context window that starts a compaction, in steps of 10. */
  autoCompactAt?: number;
  /** The same threshold in tokens; it wins over `autoCompactAt`. */
  autoCompactTokens?: number;
  /** Apps whose dev server and preview the turn-end feedback loop watches. */
  apps?: string[];
  /** The akan MCP catalogue the akan tools wrap; without one they are `akan_verify` alone. */
  catalog?: AkanToolCatalog;
  extensions?: InlineExtension[];
  customTools?: ToolDefinition[];
  /** Names of tools the `extensions` register: the session's allowlist turns off any tool it does not name. */
  toolNames?: string[];
  /** `print` for a one-shot stream, `rpc` when a host drives this process over stdio. */
  mode?: CodeAgentHostMode;
  /** How many `task` tools deep this agent already is. */
  depth?: number;
  /** The tally (tokens spent, sub-agents running) of the sub-agent tree whose `task` opened this agent. */
  subagentSpend?: SubagentSpend;
  subagentDefaults?: SubagentDefaults;
  /** The session's own model is given the `task` tools alone; its sub-agents are still built from the whole profile. */
  coordinator?: boolean;
  /** Id of a stored session to continue instead of opening a new one. */
  resume?: string;
  /** Where sessions are stored; the workspace's `.akan/code/sessions` when absent. */
  sessionDir?: string;
  systemPrompt?: AkanCodeSystemPrompt;
  allowedCommands?: string[];
  changes?: CodeAgentChanges;
}

const codeAgentCoordinatorPrompt = [
  "You have no file, shell or web tool of your own: every piece of work goes to a sub-agent through `task`.",
  '- `type: "code"` changes files and runs commands; `type: "explore"` only reads. Give it everything it needs: it cannot see this conversation.',
  "- Pass `background: true` for anything longer than a quick look, so you stay free to answer. Its report arrives as a new message: do not wait for it or poll.",
  "- Steer a running task with `task_message`, stop one with `task_stop`, and see them all with `task_list`.",
].join("\n");

const systemPromptOf = ({ systemPrompt, coordinator }: CodeAgentOptions): { systemPrompt?: AkanCodeSystemPrompt } => {
  if (!coordinator) return systemPrompt ? { systemPrompt } : {};
  const append = [codeAgentCoordinatorPrompt, systemPrompt?.append].filter(Boolean).join("\n\n");
  return { systemPrompt: { ...systemPrompt, append } };
};

/** A path is read here rather than by the host, so a browser and a terminal hand the core the same thing. */
const attachmentsOf = async (images: CodeAgentImage[] | undefined) =>
  await Promise.all(
    (images ?? []).map(async (image) => {
      if ("data" in image) return { type: "image" as const, data: image.data, mimeType: image.mime };
      const file = Bun.file(image.path);
      return {
        type: "image" as const,
        data: Buffer.from(await file.arrayBuffer()).toString("base64"),
        mimeType: file.type || "image/png",
      };
    }),
  );

export class CodeAgent {
  readonly changes: CodeAgentChanges;
  readonly #profile: CodeAgentProfile;
  readonly #gate: CodeAgentGate;
  readonly #mapper = new CodeAgentEventMapper();
  readonly #frames = new CodeAgentFrames();
  #session: AgentSession | undefined;
  #plugins:
    | { mcp: CodeAgentMcpStatus[]; dispose: () => void; resetSession: () => void; planMode?: PlanModePack }
    | undefined;
  #safeguards: CodeAgentSafeguards | undefined;
  #disposed: boolean = false;
  #paths: { workspaceRoot: string; cwd: string; sessionDir: string | undefined } = {
    workspaceRoot: "",
    cwd: "",
    sessionDir: undefined,
  };
  readonly #inputs = new CodeAgentInputs();
  readonly #model: CodeAgentModelChoice;
  readonly #interaction: CodeAgentInteraction;
  readonly #peers: CodeAgentPeers;
  readonly #background = new CodeAgentBackground({
    sessionDir: () => this.#paths.sessionDir,
    session: () => this.#session,
    emit: (body) => this.#frames.emit(body),
    prompt: async (text, origin) => await this.#prompt(text, undefined, origin),
    waitForIdle: async () => await this.waitForIdle(),
  });

  private constructor(profile: CodeAgentProfile, policy?: CodePolicyEngine, changes = new CodeAgentChanges()) {
    this.changes = changes;
    this.#profile = profile;
    this.#gate = new CodeAgentGate(profile, policy);
    const session = () => this.#require();
    const emit = (body: CodeAgentEventBody) => this.#frames.emit(body);
    const prompt = async (text: string, origin: CodeAgentInputOrigin) => await this.#prompt(text, undefined, origin);
    this.#model = new CodeAgentModelChoice({
      session,
      contextCap: profile.limits.contextTokens,
      onWarning: (message) => emit({ type: "notice", level: "warning", message }),
      onChange: () => emit({ type: "session", info: this.info }),
    });
    this.#interaction = new CodeAgentInteraction({
      profile,
      allowed: this.#gate.allowed,
      workspaceRoot: () => this.#paths.workspaceRoot,
      cwd: () => this.#paths.cwd,
      emit,
      prompt,
      onAwaiting: () => this.#mapper.noteOutcome("awaiting"),
    });
    this.#peers = new CodeAgentPeers({ profile, paths: () => this.#paths, session, emit, prompt });
  }

  static async create(options: CodeAgentOptions) {
    if (options.coordinator && !options.profile.tools.subagent)
      throw new Error("A coordinator hands its work to sub-agents, so its profile needs some (--subagents 1 or more).");
    PhotonWasm.install();
    const workspaceRoot = options.workspace.workspaceRoot;
    const cwd = options.cwd ?? workspaceRoot;
    const sessionDir = options.sessionDir ?? akanCodePaths.sessionsDir(workspaceRoot);
    const policy = CodePolicyEngine.load(workspaceRoot);
    const agent = new CodeAgent(options.profile, policy, options.changes);
    if (AkanCodeEnv.get("AKAN_CODE_PERSIST_APPROVALS") === "1" && options.profile.session.store === "file") {
      const persisted = new CodeApprovalCache().list(workspaceRoot);
      if (persisted.length) agent.#gate.allowed.allow(persisted);
    }
    if (options.allowedCommands?.length) agent.#gate.allowed.allow(options.allowedCommands);
    const autoCompactTokens = AkanCodeCompaction.normalizeTokens(options.autoCompactTokens);
    const autoCompactAt = autoCompactTokens ? undefined : AkanCodeCompaction.normalize(options.autoCompactAt);
    const settingsManager = AkanCodeServices.settings();
    const proxy = CodeAgentProxy.fromEnv(options.profile);
    const modelRuntime = await AkanCodeServices.runtime(workspaceRoot, proxy);
    const model = await akanCodeModel(modelRuntime, options.model);
    if (!options.depth && options.subagentDefaults?.model && options.profile.tools.subagent)
      await akanCodeModel(modelRuntime, options.subagentDefaults.model);
    const compaction = settingsManager.getCompactionSettings(model);
    const modelWarnings = akanCodeModelWarnings(model, compaction.reserveTokens + compaction.keepRecentTokens);
    const safeguards = new CodeAgentSafeguards({
      session: () => agent.#session,
      sessionDir: () => agent.#paths.sessionDir,
      autoCompactAt: () => agent.#model.autoCompact.at,
      limits: options.profile.limits,
      akanMode: options.profile.tools.akan,
      abort: async () => {
        await agent.abort();
      },
      onGiveUp: (error) => agent.#mapper.noteOutcome("error", error),
    });

    const sandbox = OsSandbox.forProfile(options.profile, workspaceRoot);
    const akan = await AkanCodePlugins.build({
      workspace: options.workspace,
      cwd,
      profile: options.profile,
      changes: agent.changes,
      apps: options.apps ?? [],
      ...(options.catalog ? { catalog: options.catalog } : {}),
      ...(sandbox ? { sandbox } : {}),
      canSeeImages: akanCodeModelSupportsImages(model),
      model: () => {
        const current = agent.#session?.model;
        return current ? { provider: current.provider, id: current.id } : undefined;
      },
      authorizedProviders: () => new Set(modelRuntime.getAvailableSnapshot().map((entry) => entry.provider)),
      allowedCommands: () => agent.allowed.names,
      ...(options.profile.session.store !== "memory" ? { sessionDir } : {}),
      deepseek: await DeepSeekWeb.fromRuntime(modelRuntime, !!proxy),
      depth: options.depth ?? 0,
      ...(options.subagentSpend ? { subagentSpend: options.subagentSpend } : {}),
      ...(options.subagentDefaults ? { subagentDefaults: options.subagentDefaults } : {}),
      currentSessionId: () => agent.sessionId,
      mailbox: () => agent.#peers.mailbox,
      onNotice: (message) => agent.#frames.emit({ type: "notice", level: "warning", message }),
      onAgents: (agents) => agent.#frames.emit({ type: "subagent", agents }),
      // Only a root session can be woken: a child's report goes back through the `task` call that opened it.
      ...((options.depth ?? 0) === 0 ? { background: agent.#background.hooks() } : {}),
      onAsk: (question) => agent.ask(question),
    });

    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir: akanCodePaths.globalDir(),
      settingsManager,
      ...AkanCodeServices.resourceOptions({
        workspaceRoot,
        cwd,
        profile: options.profile,
        ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
        extensions: [
          agent.#guard(),
          ...akan.extensions,
          ...safeguards.extensions(),
          ...(options.extensions ?? []),
          agent.changes.extension(cwd),
        ],
        ...systemPromptOf(options),
      }),
    });
    await resourceLoader.reload();

    const builtin = AkanCodeServices.builtinTools(options.profile.tools.builtin, cwd, sandbox);
    const { session } = await createAgentSession({
      cwd,
      agentDir: akanCodePaths.globalDir(),
      modelRuntime,
      settingsManager,
      resourceLoader,
      model,
      sessionManager: AkanCodeServices.sessions(sessionDir, cwd, options.profile, options.resume),
      noTools: "builtin",
      tools: policy.stripDeniedTools([
        ...(options.coordinator ? (akan.tasks?.toolNames ?? []) : [...builtin.names, ...akan.toolNames]),
        ...(options.toolNames ?? []),
      ]),
      customTools: [...builtin.replaced, ...(options.customTools ?? [])],
    });
    agent.#plugins = {
      mcp: akan.mcp,
      dispose: akan.dispose,
      resetSession: akan.resetSession,
      ...(akan.planMode ? { planMode: akan.planMode } : {}),
    };
    agent.#safeguards = safeguards;
    agent.#paths = {
      workspaceRoot,
      cwd,
      sessionDir: options.profile.session.store !== "memory" ? sessionDir : undefined,
    };
    await agent.#attach(session, options.mode ?? "print");
    const autoCompactWarning = agent.#model.autoCompact.fit({ percent: autoCompactAt, tokens: autoCompactTokens });
    agent.#background.attach(akan.tasks);
    agent.#openSession();
    for (const message of [...modelWarnings, ...autoCompactWarning])
      agent.#frames.emit({ type: "notice", level: "warning", message });
    return agent;
  }

  get profile() {
    return this.#profile;
  }

  get allowed() {
    return this.#gate.allowed;
  }

  get canSeeImages() {
    return this.#model.canSeeImages;
  }

  /** The workspace's stored sessions, newest first. Empty on a profile that keeps none. */
  sessions() {
    return this.#paths.sessionDir ? CodeSessionIndex.list(this.#paths.sessionDir) : [];
  }

  /** The repo, which is not `profile.paths.root` — that one is narrowed to an app by `akan code --app`. */
  get workspaceRoot() {
    return this.#paths.workspaceRoot;
  }

  /**
   * As assembled at creation: the tool allowlist is fixed then, so a server declared later is unreachable. A
   * server's `auth` still turns `required` when a call's token cannot be renewed, until a reload.
   */
  mcpServers(): CodeAgentMcpStatus[] {
    return this.#plugins?.mcp ?? [];
  }

  /** The other `akan code` sessions running in this workspace right now. */
  peers() {
    return this.#peers.list();
  }

  /** The peer receives the text as a prompt of its own, queued as a follow-up when it is mid-turn. */
  send(target: string, text: string) {
    return this.#peers.send(target, text);
  }

  get sessionId() {
    return this.#session?.sessionId ?? "";
  }

  get isStreaming() {
    return this.#session?.isStreaming ?? false;
  }

  get tokensUsed() {
    return this.#session?.getSessionStats().tokens.total ?? 0;
  }

  get info(): CodeAgentSessionInfo {
    const session = this.#require();
    const model = session.model;
    const autoCompact = this.#model.autoCompact.at;
    return {
      sessionId: session.sessionId,
      cwd: this.#profile.paths.root,
      profile: this.#profile.name,
      model: model ? { provider: model.provider, id: model.id, name: model.name } : undefined,
      canSeeImages: this.#model.canSeeImages,
      tools: session.getActiveToolNames(),
      contextTokens: model?.contextWindow,
      // Not `off`: that is a setting of a reasoning model, not the absence of reasoning.
      effort: session.supportsThinking() ? session.thinkingLevel : undefined,
      autoCompactAt: autoCompact.percent,
      ...(autoCompact.tokens ? { autoCompactTokens: autoCompact.tokens } : {}),
      name: session.sessionName,
      interaction: this.#profile.interaction,
    };
  }

  /** A `session` frame minted outside this counter would carry `seq: 0`, which every client drops. */
  announce() {
    this.#frames.emit({ type: "session", info: this.info });
    if (this.#session) this.#frames.restore(this.#session);
    this.#interaction.announce();
    this.#background.announce();
  }

  /** The background tasks of this session: the ones running, stopping one, and waiting for all of them. */
  get background() {
    return this.#background;
  }

  on(listener: (event: CodeAgentEvent) => void) {
    return this.#frames.on(listener);
  }

  /** `frames` only when `sinceSeq` is given; a client behind `replayFrom` has to reload the transcript. */
  async state({ sinceSeq }: { sinceSeq?: number } = {}): Promise<CodeAgentState> {
    const base = {
      info: this.info,
      streaming: this.isStreaming,
      replayFrom: this.#frames.replayFrom,
      tasks: this.#background.running(),
    };
    if (sinceSeq === undefined) return base;
    return { ...base, frames: this.#frames.since(sinceSeq) };
  }

  /** `requestId` names the request that carried the prompt, and comes back on the echoed message. */
  async prompt(message: string, images?: CodeAgentImage[], requestId?: string, deliverAs?: "steer" | "followUp") {
    this.#interaction.clearSuspended();
    await this.#prompt(message, images, { kind: "prompt", ...(requestId ? { requestId } : {}) }, deliverAs);
  }

  /** A message for a session at work: read between its tool calls when a turn runs, a prompt of its own otherwise. */
  async steer(message: string) {
    const session = this.#require();
    if (!session.isStreaming) return await this.#prompt(message, undefined, { kind: "system" });
    this.#inputs.add(message, { kind: "system" });
    await session.prompt(message, { streamingBehavior: "steer" });
  }

  async #prompt(
    message: string,
    images?: CodeAgentImage[],
    origin: CodeAgentInputOrigin = { kind: "system" },
    deliverAs: "steer" | "followUp" = "followUp",
  ) {
    const session = this.#require();
    // From the first prompt, not the answer, so the session is not nameless while it is worth watching.
    if (!session.sessionName && message.trim()) this.setName(codeAgentSessionName(message));
    const attachments = await attachmentsOf(images);
    const options = attachments.length ? { images: attachments } : {};
    const withdraw = this.#inputs.add(message, origin);
    try {
      if (session.isStreaming) return await session.prompt(message, { ...options, streamingBehavior: deliverAs });
      await session.prompt(message, { ...options, source: "extension" });
    } catch (error: unknown) {
      // An input the engine refused is never echoed, and would otherwise name the next echo's origin.
      withdraw();
      throw error;
    }
  }

  /**
   * `all` also stops every background task and resolves once they have ended. It always ends with an `idle` frame,
   * so a host waiting for the stop to land has one event to wait for whether or not a turn was running.
   */
  async abort({ all = false }: { all?: boolean } = {}) {
    const session = this.#require();
    const streaming = session.isStreaming;
    // The engine finalizes an interrupted message as an ordinary stop, so the abort is noted here.
    this.#mapper.noteOutcome("aborted");
    this.#interaction.stop();
    if (!all) return await session.abort().then(() => [] as string[]);
    const [stopped] = await Promise.all([this.#background.stopAll(), session.abort()]);
    if (!streaming && !session.isStreaming) this.#frames.emit({ type: "idle" });
    return stopped;
  }

  async answer(questionId: string, answer: CodeAgentAnswer) {
    return await this.#interaction.answer(questionId, answer);
  }

  async approve(approvalId: string, approved: boolean, remember?: "session") {
    return await this.#interaction.approve(approvalId, approved, remember);
  }

  async compact(instructions?: string) {
    await this.#require().compact(instructions);
  }

  /** Renames the session and says so on the wire, because a host draws the name from the session frame. */
  setName(name: string) {
    const clean = name.trim();
    if (!clean) return;
    this.#require().setSessionName(clean);
    this.#peers.rename(clean);
    this.#frames.emit({ type: "session", info: this.info });
  }

  /** Copies the session file, not memory, under a new id: the file is what a resume replays. */
  fork(name?: string, entryId?: string) {
    if (!this.#paths.sessionDir) throw new Error("This profile keeps no sessions on disk, so there is nothing to fork");
    return CodeSessionFork.fork(this.#paths.sessionDir, this.sessionId, name, entryId);
  }

  async newSession() {
    const session = this.#require();
    await this.abort({ all: true });
    this.#peers.close();
    this.#interaction.clearSuspended();
    this.#interaction.clear();
    this.#plugins?.resetSession();
    this.#safeguards?.reset();
    session.sessionManager.newSession();
    session.agent.state.messages = [];
    this.#openSession();
    this.#frames.emit({ type: "session", info: this.info });
    this.#frames.emitContext(session.getContextUsage());
    return this.info;
  }

  /** The reasoning levels this model offers, clamped by the engine to what the provider actually serves. */
  efforts(): CodeAgentEffort[] {
    return this.#model.efforts();
  }

  setEffort(effort: CodeAgentEffort) {
    this.#model.setEffort(effort);
  }

  /** Every registered provider, keyed or not — `getAvailable()` would list only what is already reachable. */
  catalogue(): CodeAgentProviderInfo[] {
    return this.#model.catalogue();
  }

  async setModel(ref: CodeAgentModelRef) {
    await this.#model.set(ref);
  }

  /** A token count wins over a percent; neither restores the default. */
  setAutoCompactAt(percent: number | undefined, tokens?: number) {
    this.#model.setAutoCompactAt(percent, tokens);
  }

  async waitForIdle() {
    await this.#require().waitForIdle();
  }

  setPlanMode(active: boolean, slug?: string) {
    const plan = this.#plugins?.planMode;
    if (!plan) return undefined;
    if (active) return plan.enter(slug);
    plan.exit();
    return undefined;
  }

  dispose() {
    this.#peers.close();
    if (this.#disposed) return;
    this.#disposed = true;
    this.#background.dispose();
    this.#interaction.clear();
    this.#frames.clear();
    this.#safeguards?.dispose();
    this.#plugins?.dispose();
    this.#session?.dispose();
  }

  async #attach(session: AgentSession, mode: CodeAgentHostMode) {
    this.#session = session;
    session.subscribe((event) => {
      for (const body of this.#mapper.map(event)) this.#frames.emit(this.#inputs.stamp(body));
      // Per turn, not per delta: the count only moves when a provider response lands.
      if (event.type === "agent_end" || event.type === "compaction_end")
        this.#frames.emitContext(session.getContextUsage());
    });
    await session.bindExtensions({
      mode,
      uiContext: new CodeAgentUi({
        ask: async (prompt, kind, choices) =>
          await this.ask({
            prompt,
            kind,
            ...(choices ? { options: choices.map((label) => ({ key: label, label })) } : {}),
            freeText: kind === "text",
          }),
        notify: (level, message) => this.#frames.emit({ type: "notice", level, message }),
      }).context(),
      abortHandler: () => void session.abort(),
      onError: (error: unknown) => this.#frames.emit({ type: "error", message: String(error), fatal: false }),
    });
  }

  #require() {
    if (!this.#session) throw new Error("CodeAgent is not started");
    return this.#session;
  }

  #openSession() {
    for (const dir of [this.#safeguards?.transcriptDir(), this.#safeguards?.toolOutputDir()])
      if (dir) this.#gate.allowReading(dir);
    this.#interaction.open(CodeAgentSuspended.fileOf(this.#paths.sessionDir, this.sessionId));
    this.#peers.open();
  }

  #guard() {
    return new CodeAgentCallGuard({
      gate: this.#gate,
      changes: this.changes,
      interaction: this.#interaction,
      canPrompt: this.#profile.ui.canPrompt,
      onRefused: ({ toolCallId, toolName, input }, reason) => {
        for (const body of this.#mapper.markBlocked(toolCallId, toolName, input, reason)) this.#frames.emit(body);
      },
    }).extension();
  }

  /** The rendered answer; `undefined` when skipped, suspended, or nobody can be prompted. */
  async ask(spec: Omit<CodeAgentQuestion, "questionId">) {
    return await this.#interaction.ask(spec);
  }
}
