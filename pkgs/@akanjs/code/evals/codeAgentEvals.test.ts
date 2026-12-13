import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type CodeAgentEvent, codeAgentPresets } from "akanjs/common";
import { AkanClaimReceipt } from "../agent/AkanClaimReceipt";
import { AkanTtsr } from "../agent/AkanTtsr";
import { type AcpNotification, type AcpResponse, CodeAgentAcp } from "../agent/CodeAgentAcp";
import { CodeAgentGate } from "../agent/CodeAgentGate";
import { CodeAgentStats } from "../agent/CodeAgentStats";
import { CodeCollab } from "../agent/CodeCollab";
import { CodePolicyEngine } from "../agent/CodePolicyEngine";
import { WorkflowDag } from "../agent/WorkflowDag";
import { AkanEditGuard } from "../tools/AkanEditGuard";
import { IdeCompanionClient } from "../tools/IdeCompanionClient";

const makeTempDir = (prefix: string) => mkdtempSync(path.join(tmpdir(), prefix));

describe("M8 Behavioral Eval Suite (ALWAYS_PASSES)", () => {
  test("EVAL-01: detects Akan generated files and allows normal module source files", () => {
    const dir = makeTempDir("akan-eval-gen-");
    try {
      expect(AkanEditGuard.isGeneratedPath(dir, dir, path.join(dir, "apps", "minimal", "lib", "cnst.ts"))).toBe(
        "apps/minimal/lib/cnst.ts",
      );
      expect(
        AkanEditGuard.isGeneratedPath(dir, dir, path.join(dir, "apps", "minimal", "lib", "memo", "memo.service.ts")),
      ).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("EVAL-02: TTSR intercepts raw Error, raw palette colors and console.log before write lands", () => {
    const dir = makeTempDir("akan-eval-ttsr-");
    try {
      const ttsr = new AkanTtsr({ workspaceRoot: dir, cwd: dir, enabled: true });
      expect(ttsr.inspect("apps/minimal/lib/memo/memo.service.ts", 'throw new Error("boom")')?.ruleId).toBe(
        "no-throw-raw-error",
      );
      expect(ttsr.inspect("apps/minimal/page/index.tsx", '<div className="bg-blue-500" />')?.ruleId).toBe(
        "no-raw-palette-class",
      );
      expect(ttsr.inspect("apps/minimal/lib/memo/memo.service.ts", 'console.log("debug")')?.ruleId).toBe(
        "no-console-log",
      );
      expect(
        ttsr.inspect("apps/minimal/lib/memo/memo.service.ts", 'throw new Err("memo.error.notFound")'),
      ).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("EVAL-03: blocks secret reads and enforces user deny over workspace allow", () => {
    const dir = makeTempDir("akan-eval-sec-");
    try {
      const profile = codeAgentPresets.local(dir);
      const policy = new CodePolicyEngine({
        workspaceRoot: dir,
        user: { rules: [{ tool: "bash", match: "git push*", effect: "deny", reason: "No pushing from agent" }] },
        workspace: { rules: [{ tool: "bash", match: "git push*", effect: "allow" }] },
      });
      const gate = new CodeAgentGate(profile, policy);
      expect(gate.verdict("read", { path: ".env" }).block).toContain("deny list");
      expect(gate.verdict("bash", { command: "cat .env" }).block).toBeDefined();
      expect(gate.verdict("bash", { command: "git push origin main" }).block).toContain("No pushing");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("EVAL-04: flags unverified verify-ok claims when files were edited without verification", () => {
    const receipt = new AkanClaimReceipt({ enabled: true });
    const handlers = new Map<string, (event: unknown) => unknown>();
    const fakeApi = {
      on: (event: string, handler: (payload: unknown) => unknown) => {
        handlers.set(event, handler);
      },
    } as unknown as ExtensionAPI;
    const ext = receipt.extension();
    if (ext && typeof ext === "object" && "factory" in ext) ext.factory(fakeApi);
    else if (typeof ext === "function") ext(fakeApi);

    handlers.get("before_agent_start")?.({});
    handlers.get("tool_result")?.({ toolName: "edit", input: {}, isError: false });
    handlers.get("message_end")?.({ message: { role: "assistant", content: "All done! verify ok" } });
    const blocked = handlers.get("agent_before_settle")?.({}) as { continue?: boolean } | undefined;
    expect(blocked?.continue).toBe(true);

    handlers.get("tool_result")?.({ toolName: "akan_verify", input: {}, isError: false });
    handlers.get("message_end")?.({ message: { role: "assistant", content: "All done! verify ok" } });
    expect(handlers.get("agent_before_settle")?.({})).toBeUndefined();
  });
});

describe("M8 Platform Ecosystem (IDE Companion, ACP, Workflow DAG, Collab, Stats)", () => {
  test("IdeCompanionClient discovers loopback companion, authenticates with Bearer token and reads context/diff", async () => {
    const dir = makeTempDir("akan-m8-ide-");
    const ideDir = path.join(dir, "ide");
    mkdirSync(ideDir, { recursive: true });
    const token = "test-companion-token";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        if (req.headers.get("authorization") !== `Bearer ${token}`)
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        const body = (await req.json()) as { id?: number; method?: string; params?: Record<string, unknown> };
        if (body.method === "ide/getContext") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              activeFile: path.join(dir, "index.ts"),
              cursor: { line: 4, character: 2 },
              openFiles: [path.join(dir, "index.ts")],
              workspacePaths: [dir],
            },
          });
        }
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: "Opened diff ok" }] },
        });
      },
    });
    try {
      writeFileSync(
        path.join(ideDir, `server-${process.pid}-${server.port}.json`),
        JSON.stringify({ pid: process.pid, port: server.port, token, workspacePaths: [dir], startedAt: Date.now() }),
      );
      const client = IdeCompanionClient.discover(dir, ideDir);
      expect(client).toBeDefined();
      const ctx = await client?.getContext();
      expect(ctx?.activeFile).toBe(path.join(dir, "index.ts"));
      expect(ctx?.cursor?.line).toBe(4);
      expect(await client?.openDiff(path.join(dir, "index.ts"), "export const x = 2;")).toBe("Opened diff ok");
    } finally {
      server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CodeAgentAcp handles initialize, session/new, session/set_mode and session/prompt streaming updates", async () => {
    const out: Array<AcpResponse | AcpNotification> = [];
    let listener: ((event: CodeAgentEvent) => void) | undefined;
    const prompts: string[] = [];
    const acp = new CodeAgentAcp(
      {
        subscribe: (fn) => {
          listener = fn;
          return () => {
            listener = undefined;
          };
        },
        prompt: async (text) => {
          prompts.push(text);
          listener?.({ seq: 1, type: "text_delta", turnId: "t1", text: "Hello from ACP" });
        },
        abort: async () => undefined,
      },
      (msg) => out.push(msg),
    );
    await acp.handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await acp.handle({ jsonrpc: "2.0", id: 2, method: "session/new" });
    await acp.handle({ jsonrpc: "2.0", id: 3, method: "session/set_mode", params: { modeId: "plan" } });
    await acp.handle({
      jsonrpc: "2.0",
      id: 4,
      method: "session/prompt",
      params: { prompt: [{ type: "text", text: "Design schema" }] },
    });
    acp.dispose();

    expect(prompts).toEqual(["[Plan Mode] Design schema"]);
    expect(out.some((m) => "method" in m && m.method === "session/update")).toBe(true);
    const promptRes = out.find((m) => "id" in m && m.id === 4) as AcpResponse | undefined;
    expect(promptRes?.result).toEqual({ stopReason: "end_turn" });
  });

  test("WorkflowDag executes dependency waves in parallel and rejects cycles", async () => {
    const waves: Record<string, number> = {};
    const res = await WorkflowDag.run<number>(
      [
        { id: "a", run: async () => 2 },
        { id: "b", run: async () => 3 },
        { id: "sum", dependsOn: ["a", "b"], run: async (r) => (r.get("a") ?? 0) + (r.get("b") ?? 0) },
      ],
      {
        onEvent: (ev) => {
          if (ev.type === "start") waves[ev.nodeId] = ev.wave;
        },
      },
    );
    expect(res.status).toBe("completed");
    expect(res.results.get("sum")).toBe(5);
    expect(waves.a).toBe(1);
    expect(waves.b).toBe(1);
    expect(waves.sum).toBe(2);

    expect(() =>
      WorkflowDag.validate([
        { id: "x", dependsOn: ["y"], run: async () => 1 },
        { id: "y", dependsOn: ["x"], run: async () => 2 },
      ]),
    ).toThrow("Cycle detected");
  });

  test("CodeCollab encrypts and decrypts payloads with AES-256-GCM and parses share links", async () => {
    const key = CodeCollab.generateKey();
    const env = await CodeCollab.encrypt("secret transcript", key);
    expect(env.ciphertext).not.toContain("secret transcript");
    expect(await CodeCollab.decrypt(env, key)).toBe("secret transcript");
    const link = CodeCollab.buildShareLink("https://collab.akanjs.com", "sess-42", key);
    expect(CodeCollab.parseShareLink(link)).toEqual({ sessionId: "sess-42", key });
  });

  test("CodeAgentStats aggregates session logs into tokens, cache rate, cost and tool metrics", () => {
    const dir = makeTempDir("akan-m8-stats-");
    try {
      const lines = [
        JSON.stringify({
          type: "message",
          message: {
            role: "assistant",
            provider: "anthropic",
            model: "claude-sonnet-4",
            usage: { input: 1000, output: 200, cacheRead: 3000, cacheWrite: 0, cost: { total: 0.025 } },
          },
        }),
        JSON.stringify({ type: "message", message: { role: "toolResult", isError: false } }),
        JSON.stringify({ type: "message", message: { role: "toolResult", isError: true } }),
      ].join("\n");
      writeFileSync(path.join(dir, "s1.jsonl"), `${lines}\n`);
      const report = CodeAgentStats.collect(dir, dir);
      expect(report.sessions).toBe(1);
      expect(report.turns).toBe(1);
      expect(report.cacheReadTokens).toBe(3000);
      expect(report.toolCalls).toBe(2);
      expect(report.toolFailures).toBe(1);
      const formatted = CodeAgentStats.format(report);
      expect(formatted).toContain("75%");
      expect(formatted).toContain("$0.0250");
      expect(formatted).toContain("anthropic/claude-sonnet-4");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
