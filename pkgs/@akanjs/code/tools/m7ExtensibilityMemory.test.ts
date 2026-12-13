import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanMemory } from "../agent/AkanMemory";
import { CodeTuiCustomCommands } from "../tui/CodeTuiCustomCommands";
import { AkanHooks } from "./AkanHooks";
import { McpClient } from "./McpClient";
import { McpOAuth } from "./McpOAuth";
import { CodeSessionSearch } from "./SessionToolPack";

const makeTempDir = (prefix: string) => mkdtempSync(path.join(tmpdir(), prefix));

describe("M7 AkanHooks declarative JSON lifecycle hooks", () => {
  test("PreToolUse blocks on exit 2, rewrites updatedInput and PostToolUse appends additionalContext", async () => {
    const dir = makeTempDir("akan-m7-hooks-");
    try {
      const hooks = new AkanHooks(dir, dir, {
        PreToolUse: [
          {
            type: "command",
            matcher: "^bash$",
            command:
              'input=$(cat); if echo "$input" | grep -q "rm -rf"; then echo "Refused dangerous rm" >&2; exit 2; fi; echo \'{"updatedInput":{"timeout":5}}\'',
          },
        ],
        PostToolUse: [
          {
            type: "command",
            matcher: ".*",
            command: 'echo \'{"additionalContext":"post-hook-note"}\'',
          },
        ],
      });

      const blocked = await hooks.dispatch("PreToolUse", { input: { command: "rm -rf /tmp/x" } }, "bash");
      expect(blocked.blocked).toBe(true);
      expect(blocked.reason).toContain("Refused dangerous rm");

      const rewritten = await hooks.dispatch("PreToolUse", { input: { command: "ls" } }, "bash");
      expect(rewritten.blocked).toBeUndefined();
      expect(rewritten.updatedInput).toEqual({ timeout: 5 });

      const post = await hooks.dispatch("PostToolUse", { toolName: "read" }, "read");
      expect(post.additionalContext).toBe("post-hook-note");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("untrusted workspace hooks are ignored while user hooks still run", async () => {
    const dir = makeTempDir("akan-m7-hooks-trust-");
    try {
      const userFile = path.join(dir, "user-hooks.json");
      const wsFile = path.join(dir, "ws-hooks.json");
      writeFileSync(userFile, JSON.stringify({ Stop: [{ type: "command", command: 'echo "user-stop"' }] }));
      writeFileSync(wsFile, JSON.stringify({ Stop: [{ type: "command", command: 'echo "ws-stop"' }] }));

      const untrusted = AkanHooks.load(dir, dir, { userFile, workspaceFile: wsFile, trustWorkspace: false });
      const res1 = await untrusted.dispatch("Stop", {});
      expect(res1.additionalContext).toBe("user-stop");

      const trusted = AkanHooks.load(dir, dir, { userFile, workspaceFile: wsFile, trustWorkspace: true });
      const res2 = await trusted.dispatch("Stop", {});
      expect(res2.additionalContext).toContain("user-stop");
      expect(res2.additionalContext).toContain("ws-stop");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M7 CodeTuiCustomCommands & skill invocation", () => {
  test("discovers .akan/code/commands, .claude/commands and skills and expands $ARGUMENTS/$1 and !`cmd`", () => {
    const dir = makeTempDir("akan-m7-cmds-");
    const home = makeTempDir("akan-m7-home-");
    try {
      mkdirSync(path.join(dir, ".akan", "code", "commands"), { recursive: true });
      mkdirSync(path.join(dir, ".claude", "skills", "deploy-check"), { recursive: true });
      writeFileSync(
        path.join(dir, ".akan", "code", "commands", "release.md"),
        "---\ndescription: Cut a release\nmodel: anthropic/claude-sonnet-4\n---\nRelease $1 with args: $ARGUMENTS and echo !`echo OK`",
      );
      writeFileSync(
        path.join(dir, ".claude", "skills", "deploy-check", "SKILL.md"),
        "---\ndescription: Check deployment\n---\nVerify k8s health.",
      );

      const discovered = CodeTuiCustomCommands.discover(dir, { homeDir: home, trustWorkspace: true });
      const release = discovered.find((c) => c.name === "release");
      const skill = discovered.find((c) => c.name === "deploy-check");
      expect(release?.description).toBe("Cut a release");
      expect(release?.model).toBe("anthropic/claude-sonnet-4");
      expect(skill?.source).toBe("skill");

      const expanded = release ? CodeTuiCustomCommands.expand(release, "v1.2.3 --dry", dir) : "";
      expect(expanded).toContain("Release v1.2.3 with args: v1.2.3 --dry and echo OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("M7 Full MCP Protocol & SSH manual OAuth callback", () => {
  test("McpClient lists/reads resources, lists/gets prompts and fires onToolsChanged", async () => {
    const dir = makeTempDir("akan-m7-mcp-");
    const serverScript = path.join(dir, "mock-mcp.ts");
    writeFileSync(
      serverScript,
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
    else if (req.method === "notifications/initialized") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\\n");
    else if (req.method === "resources/list") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { resources: [{ uri: "akan://docs/intro", name: "Intro" }] } }) + "\\n");
    else if (req.method === "resources/read") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { contents: [{ uri: req.params.uri, text: "Hello Resource" }] } }) + "\\n");
    else if (req.method === "prompts/list") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { prompts: [{ name: "audit", description: "Audit code" }] } }) + "\\n");
    else if (req.method === "prompts/get") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { messages: [{ role: "user", content: { type: "text", text: "Audit " + req.params.arguments.target } }] } }) + "\\n");
  }
});
`,
    );
    const client = new McpClient({ name: "mock", transport: "stdio", command: "bun", args: [serverScript] });
    let changed = 0;
    client.onToolsChanged = () => {
      changed += 1;
    };
    try {
      await client.connect();
      const resources = await client.listResources();
      expect(resources[0]?.uri).toBe("akan://docs/intro");
      expect(await client.readResource("akan://docs/intro")).toBe("Hello Resource");
      const prompts = await client.listPrompts();
      expect(prompts[0]?.name).toBe("audit");
      expect(await client.getPrompt("audit", { target: "memo" })).toContain("Audit memo");
      expect(changed).toBe(1);
    } finally {
      client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("McpOAuth.parseManualCallbackUrl extracts code and validates state", () => {
    const params = McpOAuth.parseManualCallbackUrl("http://127.0.0.1:33418/callback?code=abc123&state=xyz", "xyz");
    expect(params.get("code")).toBe("abc123");
    expect(() =>
      McpOAuth.parseManualCallbackUrl("http://127.0.0.1:33418/callback?code=abc&state=wrong", "xyz"),
    ).toThrow("wrong state");
  });
});

describe("M7 Prompt-Cache-Safe 3-Scope Memory & FTS5 Session Search", () => {
  test("snapshots memory once, redacts secrets in proposals and promotes on applyInbox", () => {
    const dir = makeTempDir("akan-m7-mem-");
    const userDir = path.join(dir, "user-mem");
    try {
      mkdirSync(userDir, { recursive: true });
      writeFileSync(path.join(userDir, "prefs.md"), "Always use Bun.");
      const mem = new AkanMemory(dir, { userDir });
      const snap1 = mem.snapshot();
      expect(snap1).toContain("Always use Bun.");

      const prop = mem.proposePatch(
        "project",
        "auth",
        "Token is sk-secret1234567890abcdef and Bearer tok_1234567890123456",
      );
      expect(prop.content).toContain("[REDACTED]");
      expect(prop.content).not.toContain("sk-secret");
      expect(mem.listInbox().length).toBe(1);

      expect(mem.applyInbox(prop.id)).toContain("Applied");
      expect(mem.snapshot()).toBe(snap1);

      const nextSessionMem = new AkanMemory(dir, { userDir });
      expect(nextSessionMem.snapshot()).toContain("[project] auth.md");
      expect(readFileSync(path.join(dir, ".akan", "code", "memory", "auth.md"), "utf8")).toContain("[REDACTED]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CodeSessionSearch ranks sessions using SQLite FTS5", () => {
    const hits = CodeSessionSearch.search(
      [
        { id: "s1", name: "billing", modified: "2026-12-01", text: "Stripe webhook retry logic for invoice billing" },
        { id: "s2", name: "ui", modified: "2026-12-02", text: "Button border radius and semantic theme tokens" },
      ],
      "webhook billing",
      5,
    );
    expect(hits.length).toBe(1);
    expect(hits[0]?.id).toBe("s1");
  });
});
