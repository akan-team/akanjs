import { realpathSync } from "node:fs";
import path from "node:path";
import type { App, Workspace } from "@akanjs/devkit/commandDecorators";
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import {
  type CodeAgentMcpStatus,
  type CodeAgentProfile,
  type CodeAgentQuestion,
  type CodeAgentSubagent,
  matchRoutePattern,
  parseRouteModuleKey,
} from "akanjs/common";
import { AkanDynamicRules } from "../agent/AkanDynamicRules";
import { AkanMemory } from "../agent/AkanMemory";
import { AkanTtsr } from "../agent/AkanTtsr";
import type { CodeAgentModelRef } from "../agent/akanCodeModel";
import type { CodeAgentFolder } from "../agent/CodeAgent";
import type { CodeMailbox } from "../agent/CodeMailbox";
import type { CodePolicyEngine } from "../agent/CodePolicyEngine";
import { OsSandbox } from "../agent/OsSandbox";
import { type SubagentBackground, SubagentPool, type SubagentSpend } from "../agent/SubagentPool";
import type { TurnFeedbackSource } from "../feedback/TurnFeedback";
import { AkanEditGuard } from "./AkanEditGuard";
import { AkanHooks } from "./AkanHooks";
import { AkanLanguageTools } from "./AkanLanguageTools";
import type { AkanToolCatalog } from "./AkanToolPack";
import { AskToolPack } from "./AskToolPack";
import { AstToolPack } from "./AstToolPack";
import { CodeModePack } from "./CodeModePack";
import type { DeepSeekWeb } from "./DeepSeekWeb";
import { GoalToolPack } from "./GoalToolPack";
import { HashlineEditPack } from "./HashlineEditPack";
import { IdeCompanionToolPack } from "./IdeCompanionClient";
import { LspToolPack } from "./LspToolPack";
import { MailToolPack } from "./MailToolPack";
import { McpToolPack } from "./McpToolPack";
import { PlanModePack } from "./PlanModePack";
import { PtyToolPack } from "./PtyToolPack";
import { ReadOutlinePack } from "./ReadOutlinePack";
import { SessionToolPack } from "./SessionToolPack";
import { WebToolPack } from "./WebToolPack";

export interface AkanCodePluginsOptions {
  workspace: Workspace | CodeAgentFolder;
  cwd: string;
  profile: CodeAgentProfile;
  /** Apps whose dev server should be watched, and whose page should be probed. */
  apps: string[];
  catalog?: AkanToolCatalog;
  canSeeImages: boolean;
  model?: () => CodeAgentModelRef | undefined;
  authorizedProviders?: () => Set<string>;
  allowedCommands?: () => string[];
  policy?: CodePolicyEngine;
  sessionDir?: string;
  acpMode?: boolean;
  deepseek?: DeepSeekWeb | undefined;
  /** How many `task` levels deep the owning agent is. */
  depth: number;
  /** The tally of the sub-agent tree the owning agent belongs to, when a `task` opened it. */
  subagentSpend?: SubagentSpend;
  /** Reading the current session back would spend its own window twice, so it is excluded from search. */
  currentSessionId: () => string;
  /** Late, because the session this announces to its peers does not exist yet when the pack is built. */
  mailbox: () => CodeMailbox | undefined;
  onNotice?: (message: string) => void;
  onAgents?: (agents: CodeAgentSubagent[]) => void;
  /** Given by a root session, so a `task` may keep running after the turn that started it. */
  background?: SubagentBackground;
  /** How `ask_user` reaches the person. Absent on a host that has nobody to reach. */
  onAsk?: (question: Omit<CodeAgentQuestion, "questionId">) => Promise<string | undefined>;
}

export interface AkanCodePluginsResult {
  preGateExtensions: InlineExtension[];
  extensions: InlineExtension[];
  /** Names the session's tool allowlist has to carry, or the model is told these tools do not exist. */
  toolNames: string[];
  /** Every declared MCP server and what it published, including the ones that published nothing. */
  mcp: CodeAgentMcpStatus[];
  /** The sub-agent pool, when the profile has one. */
  tasks?: SubagentPool;
  hooks?: AkanHooks;
  /** Closes anything the pack holds open — currently the MCP server connections. */
  dispose: () => void;
}

// Gated at assembly, not at call time: a capability the profile excludes is never built and costs no prompt tokens.
export class AkanCodePlugins {
  static async build(options: AkanCodePluginsOptions): Promise<AkanCodePluginsResult> {
    const mcp = await McpToolPack.connect({
      workspaceRoot: options.workspace.workspaceRoot,
      profile: options.profile,
      ...(options.onNotice ? { onNotice: options.onNotice } : {}),
    });
    const intel = AkanCodePlugins.#buildIntelligencePacks(options);
    const dispose = () => {
      mcp?.close();
      intel.dispose();
    };
    const mcpStatus = mcp?.status ?? [];
    const web = new WebToolPack({ profile: options.profile, deepseek: options.deepseek });
    const sessions = new SessionToolPack({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      ...(options.sessionDir ? { sessionDir: options.sessionDir } : {}),
      profile: options.profile,
      currentSessionId: options.currentSessionId,
    });
    const mail = new MailToolPack({ profile: options.profile, mailbox: options.mailbox });
    const onAsk = options.acpMode ? undefined : options.onAsk;
    const ask = onAsk ? new AskToolPack({ profile: options.profile, ask: onAsk }) : undefined;
    const tasks = SubagentPool.create({
      workspace: options.workspace,
      cwd: options.cwd,
      parent: options.profile,
      ...(options.model ? { model: options.model } : {}),
      ...(options.authorizedProviders ? { authorizedProviders: options.authorizedProviders } : {}),
      ...(options.allowedCommands ? { allowedCommands: options.allowedCommands } : {}),
      ...(options.catalog ? { catalog: options.catalog } : {}),
      depth: options.depth,
      ...(options.subagentSpend ? { spend: options.subagentSpend } : {}),
      ...(options.onNotice ? { onNotice: options.onNotice } : {}),
      ...(options.onAgents ? { onAgents: options.onAgents } : {}),
      ...(options.background ? { background: options.background } : {}),
    });
    const guards = AkanCodePlugins.#buildGuardPacks(options, mcp);
    const shared = {
      preGateExtensions: intel.preGateExtensions,
      extensions: [
        ...guards.extensions,
        web.extension(),
        sessions.extension(),
        mail.extension(),
        ask?.extension(),
        tasks?.extension(),
        ...intel.extensions,
      ].filter((entry): entry is InlineExtension => !!entry),
      ...(tasks ? { tasks } : {}),
      hooks: intel.hooks,
      toolNames: [
        ...guards.toolNames,
        ...(tasks?.toolNames ?? []),
        ...web.names(),
        ...sessions.names(),
        ...mail.names(),
        ...(ask?.names() ?? []),
        ...intel.toolNames,
      ],
    };
    if (!options.profile.tools.akan) return { ...shared, mcp: mcpStatus, dispose };
    const workspace = options.workspace;
    if (!("getApps" in workspace)) throw new Error(`The ${options.profile.name} profile's akan tools need a workspace`);
    //* Loaded here, not at the top: devkit's workflow, preview and verify code is most of a profile's memory.
    const [{ AkanToolPack }, { TurnFeedback }] = await Promise.all([
      import("./AkanToolPack"),
      import("../feedback/TurnFeedback"),
    ]);
    const readOnly = !options.profile.tools.builtin.includes("write");
    const pack = new AkanToolPack({
      workspace,
      cwd: options.cwd,
      mode: readOnly ? "readonly" : "apply",
      ...(options.catalog ? { catalog: options.catalog } : {}),
    });
    const extensions: InlineExtension[] = [pack.extension()];
    const sources = await AkanCodePlugins.#sources(workspace, options, readOnly);
    if (sources.length)
      extensions.push(
        new TurnFeedback(sources, {
          budget: options.profile.limits.feedback,
          ...(options.onNotice ? { onNotice: options.onNotice } : {}),
        }).extension(),
      );
    return {
      preGateExtensions: shared.preGateExtensions,
      extensions: [...extensions, ...shared.extensions],
      ...(tasks ? { tasks } : {}),
      hooks: shared.hooks,
      toolNames: [...(await pack.names()), ...shared.toolNames],
      mcp: mcpStatus,
      dispose,
    };
  }

  static #buildGuardPacks(options: AkanCodePluginsOptions, mcp: McpToolPack | undefined) {
    const editGuard = new AkanEditGuard({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      blockGenerated: options.profile.tools.akan,
      autoFormat: process.env.AKAN_CODE_AUTO_FORMAT === "1",
    });
    const hashline = new HashlineEditPack({
      cwd: options.cwd,
      enabled: options.profile.tools.builtin.includes("edit"),
      onWrite: async (file) => await editGuard.formatFile(file),
    });
    const dynamicRules = new AkanDynamicRules({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      enabled: options.profile.tools.akan,
    });
    const ttsr = new AkanTtsr({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      enabled: options.profile.tools.akan && options.profile.tools.builtin.includes("write"),
    });
    const outline = new ReadOutlinePack({ enabled: options.profile.tools.builtin.includes("read") });
    const planAsk = options.acpMode ? undefined : options.onAsk;
    const planMode = new PlanModePack({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      enabled: options.profile.tools.akan && options.profile.tools.builtin.includes("write") && options.depth === 0,
      ...(planAsk ? { ask: planAsk } : {}),
      ...(options.onNotice ? { onNotice: options.onNotice } : {}),
    });
    const goal =
      options.profile.tools.akan && options.depth === 0
        ? new GoalToolPack({
            goalFile: () => {
              const sid = options.currentSessionId();
              return sid
                ? path.join(options.workspace.workspaceRoot, ".akan", "code", "goals", `${sid}.json`)
                : undefined;
            },
            onSteps: (steps) => {
              const done = steps.filter((s) => s.status === "done").length;
              const current = steps.find((s) => s.status === "in_progress")?.title;
              options.onNotice?.(`steps ${done}/${steps.length}${current ? ` · ${current}` : ""}`);
            },
          })
        : undefined;
    const rawMcpEntries = mcp?.codemodeEntries() ?? [];
    const allowedMcpNames = options.policy
      ? new Set(options.policy.stripDeniedTools(rawMcpEntries.map((e) => e.name)))
      : null;
    const mcpEntries = (allowedMcpNames ? rawMcpEntries.filter((e) => allowedMcpNames.has(e.name)) : rawMcpEntries).map(
      (entry) => ({
        ...entry,
        execute: async (args: unknown) => {
          const hit = options.policy?.evaluate(entry.name, args, options.workspace.workspaceRoot);
          if (hit?.effect === "deny") throw new Error(hit.reason ?? `Blocked by policy for ${entry.name}.`);
          if (hit?.effect === "ask")
            throw new Error(`Tool ${entry.name} requires explicit approval; disable CodeMode or adjust policy.`);
          return await entry.execute(args);
        },
      }),
    );
    const codemode = new CodeModePack({
      enabled: mcpEntries.length > 0 && options.profile.approval !== "all",
      tools: mcpEntries,
    });
    return {
      extensions: [
        editGuard.extension(),
        outline.extension(),
        hashline.extension(),
        planMode.extension(),
        goal?.extension(),
        dynamicRules.extension(),
        ttsr.extension(),
        ...(codemode.active ? [codemode.extension()] : [mcp?.extension()]),
        mcp?.protocolExtension(),
      ].filter((entry): entry is InlineExtension => !!entry),
      toolNames: [
        ...hashline.names(),
        ...outline.names(),
        ...planMode.names(),
        ...(goal?.names() ?? []),
        ...codemode.names(),
        ...(codemode.active ? [] : (mcp?.toolNames ?? [])),
        ...(mcp?.protocolToolNames ?? []),
      ],
    };
  }

  static #buildIntelligencePacks(options: AkanCodePluginsOptions) {
    const readOnly = !options.profile.tools.builtin.includes("write");
    const akan = options.profile.tools.akan;
    const sandboxMode = options.profile.sandbox ?? OsSandbox.modeFromEnv();
    const checkWrite = (filePath: string) => {
      const generated = AkanEditGuard.isGeneratedPath(options.workspace.workspaceRoot, options.cwd, filePath);
      if (generated) return `"${generated}" is a generated Akan file and must never be hand-edited.`;
      const rel = path.relative(path.resolve(options.profile.paths.root), path.resolve(filePath));
      if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
        return `Target "${filePath}" is outside the agent root (${options.profile.paths.root}).`;
      if (options.policy?.isRestrictedPath(options.workspace.workspaceRoot, filePath))
        return `Target "${filePath}" is inside a restricted folder.`;
      return undefined;
    };
    const lang = new AkanLanguageTools({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      enabled: akan,
      readOnly,
      checkWrite,
    });
    const lsp = new LspToolPack({
      workspaceRoot: options.workspace.workspaceRoot,
      cwd: options.cwd,
      enabled: akan,
    });
    const ast = new AstToolPack({
      cwd: options.cwd,
      enabled: akan,
      readOnly,
      checkWrite,
    });
    const pty = new PtyToolPack({
      cwd: options.cwd,
      workspaceRoot: options.workspace.workspaceRoot,
      ...(sandboxMode ? { sandboxMode } : {}),
      enabled: akan && options.profile.tools.builtin.includes("bash"),
      ...(options.onNotice ? { onNotice: options.onNotice } : {}),
    });
    const ide = new IdeCompanionToolPack(options.workspace.workspaceRoot, akan && options.depth === 0);
    const hooks = AkanHooks.load(options.workspace.workspaceRoot, options.cwd);
    const memory = new AkanMemory(options.workspace.workspaceRoot);
    const memoryEnabled = akan && !readOnly && options.depth === 0;
    const preGateExtensions = [hooks.extension()].filter((entry): entry is InlineExtension => !!entry);
    const extensions = [
      lang.extension(),
      lsp.extension(),
      ast.extension(),
      pty.extension(),
      ide.extension(),
      memory.extension(memoryEnabled),
    ].filter((entry): entry is InlineExtension => !!entry);
    const toolNames = [
      ...lang.names(),
      ...lsp.names(),
      ...ast.names(),
      ...pty.names(),
      ...ide.names(),
      ...memory.names(memoryEnabled),
    ];
    const dispose = () => {
      lsp.dispose();
      pty.dispose();
    };
    return { preGateExtensions, extensions, toolNames, hooks, dispose };
  }

  static async #sources(
    workspace: Workspace,
    options: AkanCodePluginsOptions,
    readOnly: boolean,
  ): Promise<TurnFeedbackSource[]> {
    const [{ VerifyFeedback }, { DevLogFeedback }] = await Promise.all([
      import("../feedback/VerifyFeedback"),
      import("../feedback/DevLogFeedback"),
    ]);
    const sources: TurnFeedbackSource[] = [
      new VerifyFeedback({ cwd: options.cwd, readOnly }),
      new DevLogFeedback({ workspaceRoot: options.workspace.workspaceRoot, cwd: options.cwd, apps: options.apps }),
    ];
    const preview = await AkanCodePlugins.#previewTarget(options, DevLogFeedback);
    if (!preview) return sources;
    const [{ PreviewView }, { AppExecutor }, { PreviewFeedback }] = await Promise.all([
      import("@akanjs/devkit/preview"),
      import("@akanjs/devkit/executors"),
      import("../feedback/PreviewFeedback"),
    ]);
    // Said once here, or a UI turn silently skips its only visual check and reads as a clean run.
    const reason = PreviewView.unavailableReason();
    if (reason) options.onNotice?.(reason);
    else {
      const app = AppExecutor.from(workspace, preview.app);
      sources.push(
        new PreviewFeedback({
          cwd: options.cwd,
          previewUrl: preview.url,
          canSeeImages: options.canSeeImages,
          resolveRoutes: (changed) => AkanCodePlugins.#changedRoutes(app, options.cwd, changed),
        }),
      );
    }
    return sources;
  }

  static async #previewTarget(
    options: AkanCodePluginsOptions,
    DevLogFeedback: typeof import("../feedback/DevLogFeedback").DevLogFeedback,
  ) {
    for (const app of options.apps) {
      const url = await DevLogFeedback.previewUrl(options.workspace.workspaceRoot, app);
      if (url) return { app, url };
    }
    return undefined;
  }

  static async #changedRoutes(app: App, cwd: string, changedPaths: string[]): Promise<string[]> {
    const config = await app.getConfig();
    const defaultLocale = config.i18n?.defaultLocale ?? "en";
    const asNeeded = config.i18n?.localePrefix === "as-needed";
    const prefix = (routePath: string) => {
      const normalized = routePath.startsWith("/") ? routePath : `/${routePath}`;
      if (asNeeded) return normalized;
      const first = normalized.split("/").find(Boolean);
      if (first && (config.i18n?.locales ?? [defaultLocale]).includes(first)) return normalized;
      return normalized === "/" ? `/${defaultLocale}/` : `/${defaultLocale}${normalized}`;
    };
    const realOf = (file: string) => {
      try {
        return realpathSync(file);
      } catch {
        return file;
      }
    };
    const changed = new Set(changedPaths.map((rel) => realOf(path.resolve(cwd, rel))));
    const sources = await app.getRouteSources();
    const routes = sources.map((source) => ({
      route: parseRouteModuleKey(source.key),
      touched: changed.has(realOf(source.absPath)),
    }));
    const layouts = routes
      .filter(({ route, touched }) => touched && route.kind === "layout")
      .map(({ route }) => route.routeSegments.join("/"));
    const examples = config.preview?.examples ?? [];
    const reached: string[] = [];
    for (const { route, touched } of routes) {
      if (route.kind !== "page") continue;
      const segments = route.routeSegments;
      const reach = route.leaf === "_index" ? segments.length : segments.length - 1;
      const wrapped = layouts.some((layout) =>
        Array.from({ length: reach + 1 }, (_, idx) => segments.slice(0, idx).join("/")).includes(layout),
      );
      if (!touched && !wrapped) continue;
      const urlPath = route.pattern.replace(/^\/:lang/, "") || "/";
      const concrete = urlPath.includes("/:")
        ? examples.find((written) => matchRoutePattern(urlPath, written.split(/[?#]/, 1)[0] ?? ""))
        : urlPath;
      if (concrete) reached.push(prefix(concrete));
    }
    if (!reached.length) return [prefix("/")];
    return [...new Set(reached)].sort((a, b) => a.localeCompare(b)).slice(0, 8);
  }
}
