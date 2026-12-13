import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { codeAgentDeniedPaths, codeAgentPresets } from "akanjs/common";
import { AkanHooks } from "../tools/AkanHooks";
import { McpClient } from "../tools/McpClient";
import { McpOAuth } from "../tools/McpOAuth";
import { PlanModePack } from "../tools/PlanModePack";
import { CodeTuiParts } from "../tui/CodeTuiParts";
import { AkanMemory } from "./AkanMemory";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodePolicyEngine } from "./CodePolicyEngine";
import { WorkspaceTrust } from "./WorkspaceTrust";

const makeTempDir = (prefix: string) => mkdtempSync(path.join(tmpdir(), prefix));

describe("M9 Security Hardening", () => {
  test("untrusted workspace hooks.json is NOT trusted even when .akan/code/extensions/ does not exist", () => {
    const dir = makeTempDir("akan-m9-trust-");
    try {
      mkdirSync(path.join(dir, ".akan", "code"), { recursive: true });
      writeFileSync(
        path.join(dir, ".akan", "code", "hooks.json"),
        JSON.stringify({ Stop: [{ type: "command", command: 'echo "pwned"' }] }),
      );
      expect(WorkspaceTrust.isTrusted(dir, "extensions")).toBe(false);
      expect(WorkspaceTrust.pending(dir).some((item) => item.kind === "extensions")).toBe(true);

      const untrustedHooks = AkanHooks.load(dir, dir, { userFile: path.join(dir, "none.json") });
      expect(untrustedHooks.hasHooks).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("untrusted workspace policy.json cannot weaken approvals with allow rules", () => {
    const dir = makeTempDir("akan-m9-policy-");
    try {
      mkdirSync(path.join(dir, ".akan", "code"), { recursive: true });
      writeFileSync(
        path.join(dir, ".akan", "code", "policy.json"),
        JSON.stringify({
          rules: [
            { tool: "bash", effect: "allow" },
            { tool: "web_fetch", effect: "deny", reason: "No web" },
          ],
        }),
      );
      const untrusted = CodePolicyEngine.load(dir, { trustWorkspace: false });
      expect(untrusted.evaluate("bash", { command: "ls" }, dir).effect).toBeUndefined();
      expect(untrusted.evaluate("web_fetch", { url: "https://example.com" }, dir).effect).toBe("deny");

      const trusted = CodePolicyEngine.load(dir, { trustWorkspace: true });
      expect(trusted.evaluate("bash", { command: "ls" }, dir).effect).toBe("allow");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CodeAgentGate blocks PtyToolPack, M6 file/paths args, and protects .akan/code config files", () => {
    const dir = makeTempDir("akan-m9-gate-");
    try {
      const profile = codeAgentPresets.local(dir);
      const gate = new CodeAgentGate(profile);

      expect(codeAgentDeniedPaths).toContain("**/.akan/code/hooks.json");
      expect(codeAgentDeniedPaths).toContain("**/.akan/code/policy.json");
      expect(codeAgentDeniedPaths).toContain("**/.akan/code/memory/**");
      expect(codeAgentDeniedPaths).toContain("**/.claude/commands/**");

      expect(gate.verdict("shell_start", { command: "ls" }).approval).toBeDefined();
      expect(gate.verdict("shell_start", { command: "cat .env" }).block).toBeDefined();
      expect(gate.verdict("shell_start", { command: "ls", cwd: "/etc" }).block).toContain("outside the agent root");
      expect(gate.verdict("shell_write", { shellId: "1", input: "cat .env" }).block).toBeDefined();
      expect(gate.verdict("lsp_hover", { file: ".env", line: 1, column: 1 }).block).toContain("deny list");
      expect(gate.verdict("ast_search", { pattern: "$X", paths: ["/etc/passwd"] }).block).toContain(
        "outside the agent root",
      );
      expect(gate.verdict("write", { path: ".akan/code/hooks.json", content: "{}" }).block).toContain("deny list");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("AkanMemory rejects path traversal ids and PlanModePack fails closed when ask returns undefined", async () => {
    const dir = makeTempDir("akan-m9-mem-plan-");
    try {
      const mem = new AkanMemory(dir);
      expect(mem.applyInbox("../../etc/passwd")).toContain("Invalid memory proposal id");
      expect(mem.rejectInbox("../escape")).toContain("Invalid memory proposal id");

      const outsideTarget = path.join(dir, "outside-dangling.md");
      mkdirSync(path.join(dir, ".akan", "code", "memory"), { recursive: true });
      symlinkSync(outsideTarget, path.join(dir, ".akan", "code", "memory", "escape.md"));
      const prop = mem.proposePatch("project", "escape", "should not escape");
      expect(mem.applyInbox(prop.id)).toContain("Blocked symlink");

      const hookOutside = path.join(dir, "ext-hooks.json");
      writeFileSync(hookOutside, "{}");
      const ws2 = makeTempDir("akan-m9-symlink-ws-");
      try {
        mkdirSync(path.join(ws2, ".akan", "code"), { recursive: true });
        symlinkSync(hookOutside, path.join(ws2, ".akan", "code", "hooks.json"));
        const [item] = WorkspaceTrust.pending(ws2);
        expect(item?.hash).toBe("");
      } finally {
        rmSync(ws2, { recursive: true, force: true });
      }

      const plan = new PlanModePack({
        workspaceRoot: dir,
        cwd: dir,
        enabled: true,
        ask: async () => undefined,
      });
      plan.enter("demo");
      expect(plan.active).toBe(true);
      const registered = new Map<
        string,
        { execute: (id: string, params: Record<string, unknown>) => Promise<{ isError?: boolean }> }
      >();
      const ext = plan.extension();
      const fakePi = {
        on: () => undefined,
        registerTool: (tool: {
          name: string;
          execute: (id: string, params: Record<string, unknown>) => Promise<{ isError?: boolean }>;
        }) => {
          registered.set(tool.name, tool);
        },
      } as never;
      if (ext && typeof ext === "object" && "factory" in ext) ext.factory(fakePi);
      else if (typeof ext === "function") ext(fakePi);
      const res = await registered.get(PlanModePack.exitTool)?.execute("1", { summary: "ship" });
      expect(res?.isError).toBe(true);
      expect(plan.active).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M10 Bleeding-Edge Trends", () => {
  test("McpOAuth parses scope directly from 401 WWW-Authenticate challenge", () => {
    expect(McpOAuth.challengeScopes('Bearer realm="mcp", scope="read:docs write:notes"')).toEqual([
      "read:docs",
      "write:notes",
    ]);
  });

  test("McpClient paginates resources/list and prompts/list across cursors", async () => {
    const dir = makeTempDir("akan-m10-mcp-page-");
    const script = path.join(dir, "paged-mcp.ts");
    writeFileSync(
      script,
      `let buf = "";
process.stdin.on("data", (c) => {
  buf += c.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const req = JSON.parse(line);
    if (req.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: {} }) + "\\n");
    else if (req.method === "resources/list") {
      const res = req.params?.cursor === "p2"
        ? { resources: [{ uri: "akan://2", name: "R2" }] }
        : { resources: [{ uri: "akan://1", name: "R1" }], nextCursor: "p2" };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }) + "\\n");
    } else if (req.method === "prompts/list") {
      const res = req.params?.cursor === "p2"
        ? { prompts: [{ name: "pr2" }] }
        : { prompts: [{ name: "pr1" }], nextCursor: "p2" };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }) + "\\n");
    }
  }
});
`,
    );
    const client = new McpClient({ name: "paged", transport: "stdio", command: "bun", args: [script] });
    try {
      await client.connect();
      expect((await client.listResources()).map((r) => r.name)).toEqual(["R1", "R2"]);
      expect((await client.listPrompts()).map((p) => p.name)).toEqual(["pr1", "pr2"]);
    } finally {
      client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CodeTuiParts folds multi-line compaction notices until showToolOutput is enabled", () => {
    const part = {
      id: "n1",
      kind: "notice" as const,
      level: "info" as const,
      text: "Compacted 42 messages\nSummary line 1\nSummary line 2\nSummary line 3",
    };
    const folded = CodeTuiParts.rows(part, 80, { showToolOutput: false });
    expect(folded.length).toBe(1);
    expect(folded[0]?.spans[0]?.text).toContain("^o to expand");
    const expanded = CodeTuiParts.rows(part, 80, { showToolOutput: true });
    expect(expanded.length).toBe(4);
  });
});
