// Leaf and lazy imports only: `serve` must take over the console before the engine loads.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AkanCodeEnv, akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { Workspace } from "@akanjs/devkit/commandDecorators";
import { type CodeAgentProfile, codeAgentPresets, isCodeAgentPresetName } from "akanjs/common";
import { akanCodeDefaultModel, type CodeAgentModelRef } from "../agent/akanCodeModel";
import type { CodeAgentFolder } from "../agent/CodeAgent";
import { CodeAgentStreamPrinter } from "../agent/CodeAgentStreamPrinter";
import { WorkspaceTrust, type WorkspaceTrustKind } from "../agent/WorkspaceTrust";
import type { AkanToolCatalog } from "../tools/AkanToolPack";
import type { CodeTuiExit } from "../tui/CodeTui";
import { CodeTrustPrompt, type CodeTrustPromptStreams } from "./CodeTrustPrompt";

//? @akanjs/code must not depend on the CLI that loads it, so the CLI hands in what only it has.
export interface AkanCodeHost {
  catalog: AkanToolCatalog;
  openBrowser: (url: string) => void;
}

export interface AkanCodeStartOptions {
  app: string | null;
  profile: string;
  model: string | null;
  compactAt: number | null;
  compactAtTokens?: number | null;
  subagents?: number | null;
  subagentBudget?: number | null;
  json: boolean;
  thinking: boolean;
  rpc: boolean;
  rpcListen: string | null;
  interactive: boolean;
  resume: string | null;
  trustWorkspace: boolean;
  askNetwork: boolean;
  askCommands: boolean;
  ask: boolean;
  rpcBindAny: boolean;
  rpcToken: boolean;
  addDir: string[];
  systemPromptFile: string | null;
  appendSystemPromptFile: string | null;
  sessionDir: string | null;
  sandbox?: string | null;
  worktree?: boolean;
  acp?: boolean;
  stats?: boolean;
}

export interface CodeRunOptions {
  workspace: Workspace | CodeAgentFolder;
  app?: string;
  profile: string;
  model?: string;
  compactAt?: number;
  compactAtTokens?: number;
  /** How many sub-agents may run at once; `0` turns them off, absent keeps the profile's own number. */
  subagents?: number;
  /** Tokens all sub-agents of the process may spend; `0` is no ceiling, absent keeps the profile's own. */
  subagentBudget?: number;
  json: boolean;
  thinking: boolean;
  resume?: string;
  trustWorkspace?: boolean;
  askNetwork?: boolean;
  askCommands?: boolean;
  ask?: boolean;
  rpcBindAny?: boolean;
  rpcToken?: boolean;
  addDir?: string[];
  systemPromptFile?: string;
  appendSystemPromptFile?: string;
  sessionDir?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  worktree?: boolean;
  acp?: boolean;
  stats?: boolean;
}

interface CodeStartMode {
  hostAttached: boolean;
  interactive: boolean;
  ask: boolean;
}

export class AkanCodeRunner {
  readonly #host: AkanCodeHost;

  constructor(host: AkanCodeHost) {
    this.#host = host;
  }

  async start(workspace: Workspace | CodeAgentFolder, prompt: string, options: AkanCodeStartOptions) {
    if (options.stats) {
      const { CodeAgentStats } = await import("../agent/CodeAgentStats");
      const report = CodeAgentStats.collect(workspace.workspaceRoot, options.sessionDir ?? undefined);
      process.stdout.write(`${CodeAgentStats.format(report)}\n`);
      return;
    }
    const sandbox =
      options.sandbox === "read-only" ||
      options.sandbox === "workspace-write" ||
      options.sandbox === "danger-full-access"
        ? options.sandbox
        : options.sandbox
          ? (() => {
              throw new Error(
                `Unknown --sandbox mode: ${options.sandbox}. Use read-only, workspace-write, or danger-full-access.`,
              );
            })()
          : undefined;
    const run: CodeRunOptions = {
      workspace,
      ...(options.app ? { app: options.app } : {}),
      profile: options.profile,
      ...(options.model ? { model: options.model } : {}),
      ...(options.compactAt !== null ? { compactAt: options.compactAt } : {}),
      ...(typeof options.compactAtTokens === "number" ? { compactAtTokens: options.compactAtTokens } : {}),
      ...(typeof options.subagents === "number" ? { subagents: options.subagents } : {}),
      ...(typeof options.subagentBudget === "number" ? { subagentBudget: options.subagentBudget } : {}),
      json: options.json,
      thinking: options.thinking,
      ...(options.resume ? { resume: options.resume } : {}),
      trustWorkspace: options.trustWorkspace,
      askNetwork: options.askNetwork,
      askCommands: options.askCommands,
      ask: options.ask,
      rpcBindAny: options.rpcBindAny,
      rpcToken: options.rpcToken,
      addDir: options.addDir,
      ...(options.systemPromptFile ? { systemPromptFile: options.systemPromptFile } : {}),
      ...(options.appendSystemPromptFile ? { appendSystemPromptFile: options.appendSystemPromptFile } : {}),
      ...(options.sessionDir ? { sessionDir: options.sessionDir } : {}),
      ...(sandbox ? { sandbox } : {}),
      ...(options.worktree ? { worktree: true } : {}),
      ...(options.acp ? { acp: true } : {}),
    };
    if (options.acp) return await this.acp(run);
    if (options.rpcListen) return await this.serve(run, options.rpcListen);
    if (options.rpc) return await this.serve(run);
    if (options.worktree) return await this.#runInWorktree(prompt, run, options.interactive);
    const interactive = options.interactive || (!prompt.trim() && !options.json && !!process.stdout.isTTY);
    if (interactive) return await this.tui(run, prompt);
    if (!prompt.trim())
      throw new Error('akan code needs a prompt when it has no terminal: akan code "add a comment module"');
    await this.run(prompt, run);
  }

  async acp(options: CodeRunOptions) {
    await import("../agent/consoleToStderr");
    const [{ CodeAgent }, { CodeAgentAcp }] = await Promise.all([
      import("../agent/CodeAgent"),
      import("../agent/CodeAgentAcp"),
    ]);
    const start = await this.#prepare(options, { hostAttached: false, interactive: false, ask: false });
    for (const warning of start.warnings) process.stderr.write(`${warning}\n`);
    const agent = await CodeAgent.create({ ...start.agent, mode: "rpc", acpMode: true });
    AkanCodeRunner.#exitOnSignal(agent);
    try {
      await CodeAgentAcp.serveStdio({
        prompt: async (text, images) => {
          await agent.prompt(text, images);
          await agent.waitForIdle();
        },
        abort: async () => {
          await agent.abort();
        },
        subscribe: (listener) => agent.on(listener),
        setEffort: (level) => {
          if (level === "low" || level === "medium" || level === "high") agent.setEffort(level);
        },
      });
    } finally {
      agent.dispose();
    }
  }

  async #runInWorktree(prompt: string, options: CodeRunOptions, forceInteractive: boolean) {
    const { WorktreeManager } = await import("../agent/WorktreeManager");
    const manager = new WorktreeManager(options.workspace.workspaceRoot);
    const id = `cli-${Date.now().toString(36)}`;
    const wt = manager.create(id);
    process.stderr.write(`akan code worktree created at ${wt.dir}\n`);
    const baseWs = options.workspace;
    const worktreeWorkspace =
      "getApps" in baseWs
        ? (new Proxy(baseWs, {
            get(target, prop, receiver) {
              if (prop === "workspaceRoot") return wt.dir;
              const value = Reflect.get(target, prop, receiver);
              return typeof value === "function" ? value.bind(target) : value;
            },
          }) as typeof baseWs)
        : { workspaceRoot: wt.dir };
    const isolated: CodeRunOptions = { ...options, workspace: worktreeWorkspace, worktree: false };
    try {
      const interactive = forceInteractive || (!prompt.trim() && !options.json && !!process.stdout.isTTY);
      if (interactive) await this.tui(isolated, prompt);
      else await this.run(prompt, isolated);
    } finally {
      const diff = manager.diff(id);
      if (diff)
        process.stderr.write(`\nWorktree changes retained at ${wt.dir} (${diff.split("\n").length} diff lines).\n`);
      else manager.remove(id);
    }
  }

  async serve(options: CodeRunOptions, listen?: string) {
    // Must run before the engine loads, or what it logs while loading corrupts the first stdout frame.
    await import("../agent/consoleToStderr");
    const [{ CodeAgent }, { CodeAgentRpcHost }, { CodeAgentRpcListener }] = await Promise.all([
      import("../agent/CodeAgent"),
      import("../agent/CodeAgentRpcHost"),
      import("../agent/CodeAgentRpcListener"),
    ]);
    const address = listen ? CodeAgentRpcListener.parse(listen, { anyHost: !!options.rpcBindAny }) : null;
    const tcp = !!address && !("unix" in address);
    const tokenFile = tcp && options.rpcToken !== false ? AkanCodeEnv.get("AKAN_CODE_RPC_TOKEN_FILE") : undefined;
    const token = !tcp || options.rpcToken === false ? null : AkanCodeRunner.#rpcTokenFrom(tokenFile);
    const start = await this.#prepare(options, { hostAttached: false, interactive: false, ask: false });
    for (const warning of start.warnings) process.stderr.write(`${warning}\n`);
    const agent = await CodeAgent.create({ ...start.agent, mode: "rpc" });
    AkanCodeRunner.#exitOnSignal(agent);
    if (!address) return await new CodeAgentRpcHost(agent).serve();
    const listener = new CodeAgentRpcListener(new CodeAgentRpcHost(agent, null), address, { token }).listen();
    const where = "unix" in address ? address.unix : `${address.hostname}:${listener.port}`;
    const written = token && !tokenFile ? AkanCodeRunner.#writeRpcToken(listener.port ?? 0, token) : undefined;
    const tokenAt = tokenFile ?? written;
    process.stderr.write(
      tokenAt
        ? `akan code rpc listening on ${where}; open with {"auth":"<token>"}, the token is in ${tokenAt}\n`
        : `akan code rpc listening on ${where}\n`,
    );
    if (tcp && !token)
      process.stderr.write("No token is asked for, so any process on this machine can drive this agent.\n");
    try {
      await listener.serve();
    } finally {
      if (written) rmSync(written, { force: true });
    }
  }

  async tui(options: CodeRunOptions, seed: string) {
    const [{ CodeAgent }, { CodeTui }] = await Promise.all([import("../agent/CodeAgent"), import("../tui/CodeTui")]);
    const start = await this.#prepare(options, { hostAttached: false, interactive: true, ask: true });
    const agentOptions = start.agent;
    let warnings: string[] = start.warnings;
    let resume = options.resume;
    let autoCompactAt = agentOptions.autoCompactAt;
    let prompt = seed;
    let notice: string | undefined;
    // A session switch rebuilds the agent: the engine binds extensions, tools and context to it at construction.
    for (;;) {
      const agent = await CodeAgent.create({
        ...agentOptions,
        mode: "tui",
        ...(resume ? { resume } : {}),
        ...(autoCompactAt ? { autoCompactAt } : {}),
      });
      let next: CodeTuiExit | undefined;
      try {
        next = await new CodeTui(agent, {
          thinking: options.thinking,
          ...(notice ? { notice } : {}),
          warnings,
          openBrowser: this.#host.openBrowser,
        }).run(prompt);
        autoCompactAt = agent.info.autoCompactAt;
      } finally {
        agent.dispose();
      }
      if (!next) return;
      resume = next.id;
      notice = next.notice;
      warnings = [];
      prompt = "";
    }
  }

  async run(prompt: string, options: CodeRunOptions) {
    const { CodeAgent } = await import("../agent/CodeAgent");
    const ask = !!process.stdin.isTTY && !!process.stderr.isTTY;
    const start = await this.#prepare(options, { hostAttached: false, interactive: false, ask });
    for (const warning of start.warnings) process.stderr.write(`${warning}\n`);
    const agent = await CodeAgent.create(start.agent);
    const printer = new CodeAgentStreamPrinter({ json: options.json, thinking: options.thinking });
    agent.on((event) => printer.print(event));
    agent.announce();
    //* A stop ends the turn as `aborted` and lets the engine finish writing the session, so it can be resumed.
    let stopped: NodeJS.Signals | undefined;
    const stop = (signal: NodeJS.Signals) => {
      if (stopped) process.exit(signal === "SIGINT" ? 130 : 143);
      stopped = signal;
      void agent.abort({ all: true }).catch(() => {});
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      await agent.prompt(prompt);
      //* Not just the turn: a task it left in the background has to report before the process may end.
      await agent.background.drain();
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      printer.finish();
      agent.dispose();
    }
    if (stopped) process.exitCode = stopped === "SIGINT" ? 130 : 143;
  }

  async #prepare(options: CodeRunOptions, mode: CodeStartMode) {
    const profile = AkanCodeRunner.profileOf(options, mode);
    const office = !profile.tools.akan;
    //* Many accounts share one machine, so a missing `rg` or `fd` is not fetched into each home directory.
    if (office) process.env.PI_OFFLINE ??= "1";
    const trust = office
      ? []
      : await AkanCodeRunner.trust(options.workspace.workspaceRoot, profile, {
          trustWorkspace: !!options.trustWorkspace,
          ...(mode.ask && process.stdin.isTTY ? { streams: { input: process.stdin, output: process.stderr } } : {}),
        });
    const sessionDir = options.sessionDir ?? AkanCodeEnv.get("AKAN_CODE_SESSION_DIR");
    const systemPrompt = AkanCodeRunner.systemPromptOf(options);
    const agent = {
      workspace: options.workspace,
      cwd: profile.paths.root,
      profile,
      apps:
        office || !("getApps" in options.workspace)
          ? []
          : options.app
            ? [options.app]
            : await options.workspace.getApps(),
      model: AkanCodeRunner.modelOf(options.model),
      catalog: this.#host.catalog,
      ...(options.compactAt !== undefined ? { autoCompactAt: options.compactAt } : {}),
      ...(options.compactAtTokens !== undefined ? { autoCompactTokens: options.compactAtTokens } : {}),
      ...(options.resume ? { resume: options.resume } : {}),
      ...(sessionDir ? { sessionDir: path.resolve(sessionDir) } : {}),
      ...(systemPrompt ? { systemPrompt } : {}),
    };
    return { agent, warnings: [...AkanCodeRunner.startWarnings(profile, options.ask === false), ...trust] };
  }

  static systemPromptOf({ systemPromptFile, appendSystemPromptFile }: CodeRunOptions) {
    const read = (file: string | undefined) => {
      if (!file) return undefined;
      const text = readFileSync(path.resolve(file), "utf8").trim();
      if (!text) throw new Error(`${file} is empty`);
      return text;
    };
    const replace = read(systemPromptFile);
    const append = read(appendSystemPromptFile);
    return replace || append ? { ...(replace ? { replace } : {}), ...(append ? { append } : {}) } : undefined;
  }

  static profileOf(
    options: CodeRunOptions,
    { hostAttached, interactive = true }: { hostAttached: boolean; interactive?: boolean },
  ): CodeAgentProfile {
    if (!isCodeAgentPresetName(options.profile))
      throw new Error(`Unknown profile: ${options.profile}. Use local, pod, review, web, or office.`);
    if (options.app && options.profile === "office")
      throw new Error("--app narrows a workspace, and the office profile runs in a folder that is not one.");
    const root = options.app
      ? `${options.workspace.workspaceRoot}/apps/${options.app}`
      : options.workspace.workspaceRoot;
    const preset = AkanCodeRunner.#withSubagents(codeAgentPresets[options.profile](root), options);
    const dirs = (options.addDir ?? []).map((dir) => path.resolve(root, dir));
    const profile = dirs.length ? { ...preset, paths: { ...preset.paths, dirs } } : preset;
    const { askOutside: _ask, ...network } = profile.network;
    const askNetwork = options.ask !== false && options.askNetwork !== false;
    const askCommands = options.ask !== false && options.askCommands !== false;
    return {
      ...profile,
      ...(options.sandbox ? { sandbox: options.sandbox } : {}),
      ...(askNetwork ? {} : { network }),
      ...(!askCommands && profile.approval === "commands" ? { approval: "never" as const } : {}),
      ui: {
        ...profile.ui,
        canPrompt: profile.name !== "office" && AkanCodeRunner.canPrompt(profile, hostAttached, interactive),
      },
    };
  }

  // A preset without sub-agents gets one level of them: its children are for side work, not for delegating further.
  static #withSubagents(preset: CodeAgentProfile, { subagents, subagentBudget }: CodeRunOptions): CodeAgentProfile {
    if (subagents === undefined && subagentBudget === undefined) return preset;
    for (const [flag, value] of [
      ["--subagents", subagents],
      ["--subagent-budget", subagentBudget],
    ] as const)
      if (value !== undefined && (!Number.isInteger(value) || value < 0))
        throw new Error(`${flag} takes a whole number, zero or above.`);
    const own = preset.tools.subagent;
    const maxConcurrent = subagents ?? (own ? own.maxConcurrent : 0);
    const subagent = maxConcurrent
      ? { maxDepth: own ? own.maxDepth : 1, maxConcurrent, budget: subagentBudget ?? (own ? own.budget : 0) }
      : (false as const);
    return { ...preset, tools: { ...preset.tools, subagent } };
  }

  //* A host on the RPC wire is someone to ask; a pod job or a one-shot run with none must never park a turn.
  static canPrompt(profile: CodeAgentProfile, hostAttached: boolean, interactive = true) {
    const forced = AkanCodeEnv.get("AKAN_CODE_CAN_PROMPT");
    if (forced === "1") return true;
    if (forced === "0") return false;
    return hostAttached || (interactive && profile.ui.canPrompt);
  }

  static startWarnings(profile: CodeAgentProfile, unasked = false) {
    return [
      ...AkanCodeEnv.ignored(),
      ...(profile.name === "local"
        ? [
            unasked
              ? "--no-ask: this session runs shell commands and network requests without asking. The local profile is not a sandbox: it refuses known secret files, but a command can read anything you can. Use --profile pod inside a container to isolate it."
              : "The local profile is not a sandbox: it refuses known secret files and asks before a shell command and an unlisted host, but a command you approve can read anything you can. Use --profile pod inside a container to isolate it.",
          ]
        : []),
    ];
  }

  static async trust(
    workspaceRoot: string,
    profile: CodeAgentProfile,
    { trustWorkspace, streams }: { trustWorkspace: boolean; streams?: CodeTrustPromptStreams },
  ) {
    const kinds: WorkspaceTrustKind[] = profile.tools.mcp === "off" ? ["extensions"] : ["mcp", "extensions"];
    const pending = WorkspaceTrust.pending(workspaceRoot, kinds);
    if (!pending.length) return [];
    if (trustWorkspace) {
      WorkspaceTrust.approve(workspaceRoot, pending, false);
      return [];
    }
    if (streams && (await CodeTrustPrompt.ask(pending, streams))) {
      WorkspaceTrust.approve(workspaceRoot, pending, true);
      return [];
    }
    return [CodeTrustPrompt.skipped(pending)];
  }

  // Exiting, not dying of the signal, runs the `exit` handlers that clean up after the session.
  static #exitOnSignal(agent: { abort: (options: { all: boolean }) => Promise<unknown> }) {
    const exit = (code: number) => () =>
      void agent
        .abort({ all: true })
        .catch(() => {})
        .finally(() => process.exit(code));
    process.once("SIGINT", exit(130));
    process.once("SIGTERM", exit(143));
  }

  static #rpcTokenFrom(file: string | undefined) {
    if (!file || !existsSync(file)) {
      const token = randomBytes(32).toString("base64url");
      if (file) AkanCodeRunner.#writePrivate(file, token);
      return token;
    }
    const token = readFileSync(file, "utf8").trim();
    if (!token) throw new Error(`AKAN_CODE_RPC_TOKEN_FILE names ${file}, which is empty.`);
    return token;
  }

  static #writeRpcToken(port: number, token: string) {
    const file = akanCodePaths.rpcTokenFile(port);
    AkanCodeRunner.#writePrivate(file, token);
    return file;
  }

  static #writePrivate(file: string, content: string) {
    akanCodePaths.ensureGlobalDir();
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${content}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  }

  static modelOf(model: string | undefined): CodeAgentModelRef | undefined {
    if (!model) return undefined;
    const [provider, ...rest] = model.split("/");
    if (!provider || !rest.length)
      throw new Error(
        `Model must be "<provider>/<id>", e.g. ${akanCodeDefaultModel.provider}/${akanCodeDefaultModel.id}`,
      );
    return { provider, id: rest.join("/") };
  }
}
