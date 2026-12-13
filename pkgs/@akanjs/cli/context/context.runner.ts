import { runner, type Workspace } from "@akanjs/devkit/commandDecorators";
import {
  AkanContextAnalyzer,
  type AkanContextFormat,
  type AkanMcpInstallTarget,
  type AkanMcpMode,
  akanMcpInstallConfigPaths,
  buildResourceList,
  type CursorMcpConfig,
  codexMcpConfigPath,
  createAkanCodexMcpServerBlock,
  createAkanMcpServer,
  type JsonRpcRequest,
  type McpFraming,
  renderDoctorText,
  upsertCodexMcpServerBlock,
} from "@akanjs/devkit/context/akanContext";
import { parseJsonOutput } from "@akanjs/devkit/context/akanMcpContract";
import { AkanMcpToolError } from "@akanjs/devkit/context/akanMcpToolError";
import { type AkanMcpToolHost, callAkanMcpTool, listAkanMcpTools } from "@akanjs/devkit/context/akanMcpTools";
import { AppExecutor } from "@akanjs/devkit/executors";
import { Prompter } from "@akanjs/devkit/guideline/prompter";
import { appIdsOf, getMobileTargets, isPlaceholderAppId, NativeApp } from "@akanjs/devkit/mobile";
import { jsonText, type WorkflowPlan } from "@akanjs/devkit/workflow";
import { MCP_FAILURE_META } from "akanjs/common";
import { RepairRunner } from "../repair/repair.runner";
import { WorkflowRunner } from "../workflow/workflow.runner";

// Host paths fold to `<workspace>/`: they name a filesystem the model driving the agent has no business enumerating.
const toolErrorText = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\/(?:[^\s"'/]+\/)*(?=(?:pkgs|apps|libs|infra)\/)/g, "<workspace>/");
};

const mcpHost: AkanMcpToolHost = {
  listWorkflows: () => parseJsonOutput(new WorkflowRunner().list({ format: "json" })),
  explainWorkflow: (workflow) => parseJsonOutput(new WorkflowRunner().explain(workflow, { format: "json" })),
  planWorkflow: async (workspace, workflow, inputs, out) =>
    parseJsonOutput(
      await new WorkflowRunner().plan(workflow, inputs, { format: "json", out, workspace }),
    ) as WorkflowPlan,
  applyWorkflow: async (workspace, planPath, { dryRun }) =>
    parseJsonOutput(
      await new WorkflowRunner().apply(planPath, {
        format: "json",
        dryRun,
        workspace,
        operations: WorkflowRunner.operations(workspace),
      }),
    ) as Record<string, unknown>,
  validateWorkflow: async (workspace, runIdOrPlan, { includeBaselineDetails }) =>
    parseJsonOutput(
      await new WorkflowRunner().validate(runIdOrPlan, { format: "json", workspace, includeBaselineDetails }),
    ),
  repair: async (workspace, kind, options) =>
    parseJsonOutput(await new RepairRunner().repair(kind, { workspace, ...options, format: "json" })) as Record<
      string,
      unknown
    >,
};

export class ContextRunner extends runner("context") {
  async getContext(
    workspace: Workspace,
    {
      format = "markdown",
      app = null,
      module = null,
    }: { format?: AkanContextFormat; app?: string | null; module?: string | null } = {},
  ) {
    const context = await AkanContextAnalyzer.analyze(workspace, { app, module, includeAbstractContent: !!module });
    return format === "json" ? jsonText(context) : AkanContextAnalyzer.renderMarkdown(context, { module });
  }

  async doctor(
    workspace: Workspace,
    {
      format = "text",
      strict = false,
      ios = false,
    }: { format?: "text" | "json"; strict?: boolean; ios?: boolean } = {},
  ) {
    if (ios) return await this.#doctorIos(workspace, format);
    const result = await AkanContextAnalyzer.doctor(workspace, { strict });
    return { status: result.status, output: format === "json" ? jsonText(result) : renderDoctorText(result) };
  }

  // Placeholder bundle ids otherwise surface only as an opaque device-signing failure.
  async #doctorIos(
    workspace: Workspace,
    format: "text" | "json",
  ): Promise<{ status: "passed" | "failed"; output: string }> {
    const appNames = await workspace.getApps();
    const diagnostics: { severity: "warning" | "error"; code: string; path: string; message: string }[] = [];
    let toolchainChecked = false;
    for (const appName of appNames) {
      const app = AppExecutor.from(workspace, appName);
      const config = await app.getConfig();
      if (!config.hasNativeConfig) continue;
      if (!toolchainChecked) {
        toolchainChecked = true;
        const report = await NativeApp.doctor(app.cwdPath, ["ios"]);
        for (const check of report.checks.filter((check) => !check.ok || check.warn))
          diagnostics.push({
            severity: check.ok ? "warning" : "error",
            code: "native-toolchain",
            path: `${check.group} › ${check.name}`,
            message: [check.detail, check.hint].filter(Boolean).join(" "),
          });
      }
      for (const { name, config: target } of await getMobileTargets(app)) {
        const placeholder = appIdsOf(target.appId).find(isPlaceholderAppId);
        if (!placeholder) continue;
        diagnostics.push({
          severity: "warning",
          code: "mobile-appid-placeholder",
          path: `apps/${appName}/akan.config.ts`,
          message: `Native target '${name}' uses placeholder bundle id '${placeholder}'. Apple's developer portal almost always already claims it, so signing to a physical device fails with "cannot be registered to your development team". Set a unique native.appId (reverse-DNS of your org).`,
        });
      }
    }
    const status = diagnostics.some((diagnostic) => diagnostic.severity === "error") ? "failed" : "passed";
    if (format === "json") return { status, output: jsonText({ schemaVersion: 1, kind: "ios", status, diagnostics }) };
    const lines = [`Akan iOS diagnostics for ${workspace.repoName}`];
    if (diagnostics.length === 0) lines.push("  No native configuration issues found.");
    else
      for (const diagnostic of diagnostics) {
        lines.push(`  [${diagnostic.severity}] ${diagnostic.code}: ${diagnostic.message}`);
        lines.push(`    ${diagnostic.path}`);
      }
    return { status, output: lines.join("\n") };
  }

  async getGuidelineResource(name: string) {
    return await Prompter.getInstruction(name);
  }

  async installMcp(
    workspace: Workspace,
    target: AkanMcpInstallTarget,
    { force = false, mode = "readonly" }: { force?: boolean; mode?: AkanMcpMode } = {},
  ) {
    if (target === "codex") return await this.#installCodexMcp(workspace, { force, mode });
    return await this.#installJsonMcp(workspace, target, { force, mode });
  }

  // Cursor (.cursor/mcp.json) and Claude Code (.mcp.json) share a JSON `mcpServers` map.
  async #installJsonMcp(
    workspace: Workspace,
    target: "cursor" | "claude",
    { force, mode }: { force: boolean; mode: AkanMcpMode },
  ) {
    const configPath = akanMcpInstallConfigPaths[target];
    const existing = (await workspace.exists(configPath))
      ? ((await workspace.readJson(configPath)) as CursorMcpConfig)
      : {};
    const mcpServers = existing.mcpServers ?? {};
    const currentAkanServer = mcpServers.akan;
    const nextAkanServer = createAkanMcpServer(target, mode);
    if (currentAkanServer && !force && JSON.stringify(currentAkanServer) !== JSON.stringify(nextAkanServer)) {
      throw new Error(`${configPath} already has an "akan" MCP server. Re-run with --force to overwrite it.`);
    }
    const nextConfig: CursorMcpConfig = { ...existing, mcpServers: { ...mcpServers, akan: nextAkanServer } };
    await workspace.writeFile(configPath, nextConfig);
    return configPath;
  }

  // Codex (.codex/config.toml) is TOML, so only the [mcp_servers.akan] table is upserted, as text.
  async #installCodexMcp(workspace: Workspace, { force, mode }: { force: boolean; mode: AkanMcpMode }) {
    const existing = (await workspace.exists(codexMcpConfigPath)) ? await workspace.readFile(codexMcpConfigPath) : "";
    const merged = upsertCodexMcpServerBlock(existing, createAkanCodexMcpServerBlock(mode), { force });
    await workspace.writeFile(codexMcpConfigPath, merged);
    return codexMcpConfigPath;
  }

  listMcpTools(mode: AkanMcpMode = "readonly", { guidelineNames = [] }: { guidelineNames?: readonly string[] } = {}) {
    return listAkanMcpTools(mode, { guidelineNames });
  }

  async callMcpTool(
    workspace: Workspace,
    name: string,
    args: Record<string, unknown> = {},
    { mode = "readonly" }: { mode?: AkanMcpMode } = {},
  ) {
    return await callAkanMcpTool(workspace, name, args, { mode, host: mcpHost });
  }

  //? `isError` in the result, not a JSON-RPC error: a protocol error never reaches the model, which then retries.
  async answerMcpTool(
    workspace: Workspace,
    name: string,
    args: Record<string, unknown>,
    { mode = "readonly" }: { mode?: AkanMcpMode } = {},
  ) {
    try {
      const result = await this.callMcpTool(workspace, name, args, { mode });
      const text = typeof result === "string" ? result : jsonText(result, { trailingNewline: false });
      return { content: [{ type: "text", text }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: toolErrorText(error) }],
        isError: true,
        _meta: { [MCP_FAILURE_META]: AkanMcpToolError.failureOf(error) },
      };
    }
  }

  async runMcp(workspace: Workspace, { mode = "readonly" }: { mode?: AkanMcpMode } = {}) {
    const decoder = new TextDecoder();
    let buffer = "";
    const writeMessage = (message: unknown, framing: McpFraming) => {
      const payload = JSON.stringify(message);
      if (framing === "newline") process.stdout.write(`${payload}\n`);
      else process.stdout.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
    };
    // `id ?? null`: JSON-RPC 2.0 §5 requires the member, and `JSON.stringify` silently drops an undefined one.
    const respond = (id: JsonRpcRequest["id"], result: unknown, framing: McpFraming) => {
      writeMessage({ jsonrpc: "2.0", id: id ?? null, result }, framing);
    };
    const respondError = (id: JsonRpcRequest["id"], code: number, message: string, framing: McpFraming) => {
      writeMessage({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, framing);
    };
    const guidelineNames = await Prompter.listGuidelines();
    const resources = buildResourceList(guidelineNames);
    const readResource = async (uri: string) => {
      if (uri === "akan://docs/framework")
        return { uri, mimeType: "text/markdown", text: await Prompter.getInstruction("framework") };
      const guideline = /^akan:\/\/guidelines\/(.+)$/.exec(uri)?.[1];
      if (guideline) return { uri, mimeType: "text/markdown", text: await Prompter.getInstruction(guideline) };
      const context = await AkanContextAnalyzer.analyze(workspace);
      if (uri === "akan://workspace/summary")
        return { uri, mimeType: "application/json", text: jsonText(context, { trailingNewline: false }) };
      if (uri === "akan://workspace/apps")
        return { uri, mimeType: "application/json", text: jsonText(context.apps, { trailingNewline: false }) };
      if (uri === "akan://workspace/modules")
        return {
          uri,
          mimeType: "application/json",
          text: jsonText(AkanContextAnalyzer.findModules(context), { trailingNewline: false }),
        };
      const abstractMatch = uri.match(/^akan:\/\/workspace\/modules\/(.+)\/abstract$/);
      if (abstractMatch) {
        const detailed = await AkanContextAnalyzer.analyze(workspace, {
          module: abstractMatch[1],
          includeAbstractContent: true,
        });
        const abstract = AkanContextAnalyzer.findModules(detailed, abstractMatch[1])[0]?.abstract;
        return { uri, mimeType: "text/markdown", text: abstract?.content ?? "" };
      }
      throw new Error(`Unknown resource: ${uri}`);
    };
    // Every throw becomes a JSON-RPC error: an escaping rejection killed the server, printed to stdout (the protocol).
    const handleRequest = async (request: JsonRpcRequest, framing: McpFraming) => {
      const params = request.params ?? {};
      if (request.method === "initialize") {
        respond(
          request.id,
          {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: "akan", version: process.env.AKAN_VERSION ?? "0.0.0" },
          },
          framing,
        );
      } else if (request.method === "tools/list") {
        respond(request.id, { tools: this.listMcpTools(mode, { guidelineNames }) }, framing);
      } else if (request.method === "tools/call") {
        const name = params.name as string;
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        respond(request.id, await this.answerMcpTool(workspace, name, args, { mode }), framing);
      } else if (request.method === "resources/list") {
        respond(request.id, { resources }, framing);
      } else if (request.method === "resources/read") {
        respond(request.id, { contents: [await readResource(params.uri as string)] }, framing);
      } else {
        respondError(request.id, -32601, `Unknown method: ${request.method}`, framing);
      }
    };
    // No `id` is a notification (e.g. `notifications/cancelled`), which JSON-RPC 2.0 §4.1 forbids answering.
    const handle = async (request: JsonRpcRequest, framing: McpFraming) => {
      if (request.id === undefined || request.id === null) return;
      try {
        await handleRequest(request, framing);
      } catch (error) {
        respondError(request.id, -32603, error instanceof Error ? error.message : String(error), framing);
      }
    };
    // Undecodable input is answered with a `null` id (§5), never thrown: a half-written frame must not end the session.
    const handleFrame = async (payload: string, framing: McpFraming) => {
      let request: JsonRpcRequest;
      try {
        request = JSON.parse(payload) as JsonRpcRequest;
      } catch (error) {
        respondError(null, -32700, error instanceof Error ? error.message : String(error), framing);
        return;
      }
      if (!request || typeof request !== "object" || typeof request.method !== "string") {
        respondError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 object with a method", framing);
        return;
      }
      await handle(request, framing);
    };
    const parseContentLengthMessage = async () => {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return false;
      const header = buffer.slice(0, headerEnd);
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        buffer = buffer.slice(headerEnd + 4);
        return true;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      const bodyEnd = bodyStart + length;
      if (buffer.length < bodyEnd) return false;
      const body = buffer.slice(bodyStart, bodyEnd);
      buffer = buffer.slice(bodyEnd);
      await handleFrame(body, "content-length");
      return true;
    };
    const parseLineMessage = async () => {
      const lineEnd = buffer.indexOf("\n");
      if (lineEnd < 0) return false;
      const line = buffer.slice(0, lineEnd).trim();
      buffer = buffer.slice(lineEnd + 1);
      if (!line) return true;
      await handleFrame(line, "newline");
      return true;
    };
    const parse = async () => {
      for (;;) {
        buffer = buffer.trimStart();
        if (/^Content-Length:/i.test(buffer)) {
          if (await parseContentLengthMessage()) continue;
          return;
        }
        if (buffer.includes("\r\n\r\n") && (await parseContentLengthMessage())) continue;
        if (await parseLineMessage()) continue;
        return;
      }
    };
    for await (const chunk of Bun.stdin.stream()) {
      buffer += decoder.decode(chunk);
      await parse();
    }
  }
}
