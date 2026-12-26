import { AkanCodeEnv, akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { Workspace } from "@akanjs/devkit/command";
import {
  type AgentSession,
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  type ExtensionAPI,
  type InlineExtension,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { AkanCodePlugins } from "../tools/AkanCodePlugins";
import type { AkanToolCatalog } from "../tools/AkanToolPack";
import { DeepSeekWeb } from "../tools/DeepSeekWeb";
import type { PlanModePack } from "../tools/PlanModePack";
import {
  type CodeAgentAnswer,
  codeAgentClip,
  type CodeAgentEffort,
  type CodeAgentEvent,
  type CodeAgentImage,
  type CodeAgentInputOrigin,
  codeAgentLabelChars,
  type CodeAgentMcpStatus,
  type CodeAgentProfile,
  type CodeAgentProviderInfo,
  type CodeAgentQuestion,
  codeAgentRenderAnswer,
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
import { CodeAgentAsks } from "./CodeAgentAsks";
import { CodeAgentAutoCompact } from "./CodeAgentAutoCompact";
import { CodeAgentBackground } from "./CodeAgentBackground";
import { CodeAgentChanges } from "./CodeAgentChanges";
import { CodeAgentEventMapper } from "./CodeAgentEventMapper";
import { CodeAgentFrames } from "./CodeAgentFrames";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodeAgentInputs } from "./CodeAgentInputs";
import { CodeAgentProxy } from "./CodeAgentProxy";
import { CodeAgentSafeguards } from "./CodeAgentSafeguards";
import { CodeAgentSuspended } from "./CodeAgentSuspended";
import { CodeAgentUi } from "./CodeAgentUi";
import { CodeMailbox } from "./CodeMailbox";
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

const textOf = (content: unknown) => {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "object" && part && "text" in part ? String(part.text) : ""))
    .join("")
    .trim();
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
  readonly #asks = new CodeAgentAsks();
  #suspended = new CodeAgentSuspended(null);
  readonly #frames = new CodeAgentFrames();
  #session: AgentSession | undefined;
  #plugins:
    | { mcp: CodeAgentMcpStatus[]; dispose: () => void; resetSession: () => void; planMode?: PlanModePack }
    | undefined;
  #safeguards: CodeAgentSafeguards | undefined;
  #disposed: boolean = false;
  #mailbox: CodeMailbox | undefined;
  #paths: { workspaceRoot: string; cwd: string; sessionDir: string | undefined } = {
    workspaceRoot: "",
    cwd: "",
    sessionDir: undefined,
  };
  readonly #autoCompact: CodeAgentAutoCompact;
  readonly #inputs = new CodeAgentInputs();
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
    this.#autoCompact = new CodeAgentAutoCompact(() => this.#require(), profile.limits.contextTokens);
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
      autoCompactAt: () => agent.#autoCompact.at,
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
      mailbox: () => agent.#mailbox,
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
          agent.#gateExtension(),
          ...akan.extensions,
          ...safeguards.extensions(),
          ...(options.extensions ?? []),
          agent.changes.extension(cwd),
        ],
        ...systemPromptOf(options),
      }),
    });
    await resourceLoader.reload();

    const bashSandbox = sandbox && options.profile.tools.builtin.includes("bash") ? sandbox : undefined;
    const builtinTools = bashSandbox
      ? options.profile.tools.builtin.filter((name) => name !== "bash")
      : options.profile.tools.builtin;
    const customTools: ToolDefinition[] = [
      ...(bashSandbox
        ? [
            createBashToolDefinition(cwd, {
              operations: OsSandbox.createBashOperations(bashSandbox),
            }) as unknown as ToolDefinition,
          ]
        : []),
      ...(options.customTools ?? []),
    ];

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
        ...(options.coordinator
          ? (akan.tasks?.toolNames ?? [])
          : [...builtinTools, ...(bashSandbox ? ["bash"] : []), ...akan.toolNames]),
        ...(options.toolNames ?? []),
      ]),
      customTools: customTools.length ? customTools : undefined,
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
    const transcripts = safeguards.transcriptDir();
    if (transcripts) agent.#gate.allowReading(transcripts);
    const toolOutputs = safeguards.toolOutputDir();
    if (toolOutputs) agent.#gate.allowReading(toolOutputs);
    const autoCompactWarning = agent.#autoCompact.fit({ percent: autoCompactAt, tokens: autoCompactTokens });
    agent.#background.attach(akan.tasks);
    agent.#suspended = new CodeAgentSuspended(CodeAgentSuspended.fileOf(agent.#paths.sessionDir, agent.sessionId));
    if (agent.#paths.sessionDir && options.profile.session.store === "file" && options.profile.session.crossSession)
      agent.#openMail(akanCodePaths.mailDir(workspaceRoot), cwd);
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
    const model = this.#session?.model;
    return model ? akanCodeModelSupportsImages(model) : false;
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
    return this.#mailbox?.peers() ?? [];
  }

  /** The peer receives the text as a prompt of its own, queued as a follow-up when it is mid-turn. */
  send(target: string, text: string) {
    const mailbox = this.#mailbox;
    if (!mailbox) throw new Error("This profile keeps no shared mailbox, so it has no peers.");
    const peer = mailbox.find(target);
    if (!peer) throw new Error(`No live session matches "${target}". Ask for the list first.`);
    mailbox.send(peer.id, text);
    return peer;
  }

  #openMail(dir: string, cwd: string) {
    const session = this.#session;
    if (!session) return;
    this.#mailbox = new CodeMailbox(dir, session.sessionId, session.sessionName ?? session.sessionId.slice(0, 8));
    this.#mailbox.open(cwd, (mail) => {
      const from = `${mail.fromName} (${mail.from.slice(0, 8)})`;
      this.#frames.emit({ type: "notice", level: "info", message: `message from ${from}` });
      void this.#prompt(`Message from another session — ${from}:\n${mail.text}`, undefined, {
        kind: "peer",
      }).catch((error: unknown) => this.#frames.emit({ type: "notice", level: "error", message: String(error) }));
    });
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
    return {
      sessionId: session.sessionId,
      cwd: this.#profile.paths.root,
      profile: this.#profile.name,
      model: model ? { provider: model.provider, id: model.id, name: model.name } : undefined,
      canSeeImages: akanCodeModelSupportsImages(model),
      tools: session.getActiveToolNames(),
      contextTokens: model?.contextWindow,
      // Not `off`: that is a setting of a reasoning model, not the absence of reasoning.
      effort: session.supportsThinking() ? session.thinkingLevel : undefined,
      autoCompactAt: this.#autoCompact.at.percent,
      ...(this.#autoCompact.at.tokens ? { autoCompactTokens: this.#autoCompact.at.tokens } : {}),
      name: session.sessionName,
      interaction: this.#profile.interaction,
    };
  }

  /** A `session` frame minted outside this counter would carry `seq: 0`, which every client drops. */
  announce() {
    this.#frames.emit({ type: "session", info: this.info });
    this.#restore();
    //* A resumed worker says again what it is still waiting on, or a host that reattached has no card to answer.
    const { question, approvals } = this.#suspended;
    if (question) this.#frames.emit({ type: "question", question });
    for (const request of approvals) this.#frames.emit({ type: "approval", request });
    this.#background.announce();
  }

  /** The background tasks of this session: the ones running, stopping one, and waiting for all of them. */
  get background() {
    return this.#background;
  }

  // Prose only: a past turn's tool calls would redraw rows nobody waits on, against a tree that has moved since.
  #restore() {
    const session = this.#session;
    if (!session) return;
    const turnId = `restored:${session.sessionId}`;
    for (const message of session.messages) {
      if (message.role !== "user" && message.role !== "assistant") continue;
      const text = textOf(message.content);
      if (text) this.#frames.emit({ type: "message", turnId, role: message.role, text });
    }
    // Also on resume, or a session reopened at 80% shows no usage until its next turn ends.
    this.#frames.emitContext(session.getContextUsage());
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
    this.#suspended.clear();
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
    this.#asks.clear();
    if (!all) return await session.abort().then(() => [] as string[]);
    const [stopped] = await Promise.all([this.#background.stopAll(), session.abort()]);
    if (!streaming && !session.isStreaming) this.#frames.emit({ type: "idle" });
    return stopped;
  }

  // Not via `prompt`: that opens a turn with the question slot still filled, which the engine does not stop.
  async answer(questionId: string, answer: CodeAgentAnswer) {
    const question = this.#asks.questionOf(questionId);
    const rendered = question ? codeAgentRenderAnswer(question, answer) : (answer.text ?? "");
    if (this.#asks.answer(questionId, rendered)) {
      this.#frames.emit({ type: "question_resolved", questionId, answer, rendered });
      return true;
    }
    if (this.#profile.interaction.question !== "suspend") return false;
    const suspended = this.#suspended.takeQuestion(questionId);
    if (!suspended) return false;
    const suspendedRendered = codeAgentRenderAnswer(suspended, answer);
    this.#frames.emit({ type: "question_resolved", questionId, answer, rendered: suspendedRendered });
    // As prose: compaction and the next turn read message content only, so a structured-only answer is lost.
    await this.#prompt(`The user answered: ${suspendedRendered}\nContinue the task.`, undefined, { kind: "answer" });
    return true;
  }

  async approve(approvalId: string, approved: boolean, remember?: "session") {
    if (this.#asks.resolveApproval(approvalId, approved)) {
      const remembered = this.allowed.settle(approvalId, approved && remember === "session");
      if (remembered.length && AkanCodeEnv.get("AKAN_CODE_PERSIST_APPROVALS") === "1" && this.#paths.workspaceRoot) {
        const cache = new CodeApprovalCache();
        for (const cmd of remembered) cache.grant(this.#paths.workspaceRoot, cmd);
      }
      this.#frames.emit({
        type: "approval_resolved",
        approvalId,
        approved,
        ...(remembered.length ? { remembered } : {}),
      });
      for (const covered of this.allowed.covered())
        if (this.#asks.resolveApproval(covered, true))
          this.#frames.emit({ type: "approval_resolved", approvalId: covered, approved: true });
      return true;
    }
    if (this.#profile.interaction.approval !== "suspend") return false;
    if (!this.#suspended.takeApproval(approvalId)) return false;
    this.#frames.emit({ type: "approval_resolved", approvalId, approved });
    if (approved)
      await this.#prompt("The user approved the pending action. Retry it and continue.", undefined, {
        kind: "answer",
      });
    return true;
  }

  async compact(instructions?: string) {
    await this.#require().compact(instructions);
  }

  /** Renames the session and says so on the wire, because a host draws the name from the session frame. */
  setName(name: string) {
    const clean = name.trim();
    if (!clean) return;
    this.#require().setSessionName(clean);
    this.#mailbox?.rename(clean, this.#profile.paths.root);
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
    this.#mailbox?.close();
    this.#mailbox = undefined;
    this.#suspended.clear();
    this.#asks.clear();
    this.#plugins?.resetSession();
    this.#safeguards?.reset();
    session.sessionManager.newSession();
    session.agent.state.messages = [];
    const transcripts = this.#safeguards?.transcriptDir();
    if (transcripts) this.#gate.allowReading(transcripts);
    const toolOutputs = this.#safeguards?.toolOutputDir();
    if (toolOutputs) this.#gate.allowReading(toolOutputs);
    this.#suspended = new CodeAgentSuspended(CodeAgentSuspended.fileOf(this.#paths.sessionDir, session.sessionId));
    if (this.#paths.sessionDir && this.#profile.session.store === "file" && this.#profile.session.crossSession)
      this.#openMail(akanCodePaths.mailDir(this.#paths.workspaceRoot), this.#paths.cwd);
    this.#frames.emit({ type: "session", info: this.info });
    this.#frames.emitContext(session.getContextUsage());
    return this.info;
  }

  /** The reasoning levels this model offers, clamped by the engine to what the provider actually serves. */
  efforts(): CodeAgentEffort[] {
    const session = this.#session;
    if (!session?.supportsThinking()) return [];
    return session.getAvailableThinkingLevels();
  }

  setEffort(effort: CodeAgentEffort) {
    const session = this.#require();
    if (!session.supportsThinking()) throw new Error(`${session.model?.id ?? "this model"} does no reasoning`);
    // The engine clamps rather than refuses, so the frame that follows is the level that took, not the one asked.
    session.setThinkingLevel(effort);
    this.#frames.emit({ type: "session", info: this.info });
  }

  /** Every registered provider, keyed or not — `getAvailable()` would list only what is already reachable. */
  catalogue(): CodeAgentProviderInfo[] {
    const runtime = this.#session?.modelRuntime;
    if (!runtime) return [];
    const current = this.#session?.model;
    return runtime
      .getProviders()
      .map((provider) => ({
        id: provider.id,
        name: provider.name ?? provider.id,
        authorized: runtime.hasConfiguredAuth(provider.id),
        models: (runtime.getModels(provider.id) ?? []).map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
          current: model.provider === current?.provider && model.id === current?.id,
        })),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async setModel(ref: CodeAgentModelRef) {
    const session = this.#require();
    const model = await akanCodeModel(session.modelRuntime, ref);
    if (!model) throw new Error(`Unknown model: ${ref.provider}/${ref.id}`);
    await session.setModel(model);
    for (const message of this.#autoCompact.fit()) this.#frames.emit({ type: "notice", level: "warning", message });
    this.#frames.emit({ type: "session", info: this.info });
  }

  /** A token count wins over a percent; neither restores the default. */
  setAutoCompactAt(percent: number | undefined, tokens?: number) {
    this.#autoCompact.set(percent, tokens);
    this.#frames.emit({ type: "session", info: this.info });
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
    this.#mailbox?.close();
    if (this.#disposed) return;
    this.#disposed = true;
    this.#background.dispose();
    this.#asks.clear();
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

  #gateExtension(): InlineExtension {
    return {
      name: "akan-profile-gate",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", async (event, { signal }) => {
          await this.changes.released(signal);
          if (signal?.aborted)
            return this.#refuse(event.toolCallId, event.toolName, event.input, "The turn was stopped.");
          const verdict = this.#gate.verdict(event.toolName, event.input);
          if (verdict.block) return this.#refuse(event.toolCallId, event.toolName, event.input, verdict.block);
          if (!verdict.approval) return undefined;
          if (!this.#profile.ui.canPrompt) {
            const refusal = this.#gate.unattendedRefusal(event.toolName, verdict);
            if (refusal) return this.#refuse(event.toolCallId, event.toolName, event.input, refusal);
            return undefined;
          }
          const approved = await this.#requestApproval(
            event.toolCallId,
            event.toolName,
            verdict.approval,
            verdict.remember,
          );
          if (approved) return undefined;
          return this.#refuse(event.toolCallId, event.toolName, event.input, "The user declined this action.");
        });
      },
    };
  }

  #refuse(toolCallId: string, toolName: string, args: unknown, reason: string) {
    for (const body of this.#mapper.markBlocked(toolCallId, toolName, args, reason)) this.#frames.emit(body);
    return { block: true, reason };
  }

  async #requestApproval(toolCallId: string, name: string, summary: string, offered?: string[]) {
    // Nobody to ask means nobody to refuse: a pod would otherwise deny every write it was created to make.
    if (!this.#profile.ui.canPrompt) return true;
    const approvalId = this.#asks.nextId("a");
    const suspends = this.#profile.interaction.approval === "suspend";
    // A suspended approval ends its turn, and the retry is a new call, so there is no session answer to offer.
    const remember = suspends ? undefined : offered;
    const request = {
      approvalId,
      toolCallId,
      name,
      summary: codeAgentClip(summary, codeAgentLabelChars),
      policy: this.#profile.approval,
      ...(remember ? { remember } : {}),
    };
    this.#frames.emit({ type: "approval", request });
    if (suspends) {
      this.#suspended.addApproval(request);
      this.#mapper.noteOutcome("awaiting");
      return false;
    }
    if (remember) this.allowed.offer(approvalId, remember);
    const approved = await this.#asks.openApproval(approvalId);
    this.allowed.settle(approvalId, false);
    return approved;
  }

  /** The rendered answer; `undefined` when skipped, suspended, or nobody can be prompted. */
  async ask(spec: Omit<CodeAgentQuestion, "questionId">) {
    const question: CodeAgentQuestion = { questionId: this.#asks.nextId("q"), ...spec };
    if (!this.#profile.ui.canPrompt) {
      this.#frames.emit({ type: "question_skipped", question, reason: "no-host" });
      return undefined;
    }
    this.#frames.emit({ type: "question", question });
    if (this.#profile.interaction.question === "suspend") {
      this.#suspended.setQuestion(question);
      this.#mapper.noteOutcome("awaiting");
      return undefined;
    }
    return (await this.#asks.openQuestion(question)) || undefined;
  }
}
