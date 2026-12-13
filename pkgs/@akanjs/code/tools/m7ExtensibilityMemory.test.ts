import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { McpClient } from "./McpClient";
import { McpOAuth } from "./McpOAuth";
import { CodeSessionSearch } from "./SessionToolPack";

const makeTempDir = (prefix: string) => mkdtempSync(path.join(tmpdir(), prefix));

describe("M7 Full MCP Protocol & SSH manual OAuth callback", () => {
  test("McpClient paginates resources/prompts, reads them and fires onToolsChanged", async () => {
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
    else if (req.method === "resources/list") {
      const res = req.params?.cursor === "p2"
        ? { resources: [{ uri: "akan://docs/two", name: "Two" }] }
        : { resources: [{ uri: "akan://docs/intro", name: "Intro" }], nextCursor: "p2" };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }) + "\\n");
    } else if (req.method === "resources/read") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { contents: [{ uri: req.params.uri, text: "Hello Resource" }] } }) + "\\n");
    else if (req.method === "prompts/list") {
      const res = req.params?.cursor === "p2"
        ? { prompts: [{ name: "pr2" }] }
        : { prompts: [{ name: "audit", description: "Audit code" }], nextCursor: "p2" };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }) + "\\n");
    } else if (req.method === "prompts/get") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { messages: [{ role: "user", content: { type: "text", text: "Audit " + req.params.arguments.target } }] } }) + "\\n");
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
      expect(resources.map((r) => r.uri)).toEqual(["akan://docs/intro", "akan://docs/two"]);
      expect(await client.readResource("akan://docs/intro")).toBe("Hello Resource");
      const prompts = await client.listPrompts();
      expect(prompts.map((p) => p.name)).toEqual(["audit", "pr2"]);
      expect(await client.getPrompt("audit", { target: "memo" })).toContain("Audit memo");
      expect(changed).toBe(1);
    } finally {
      client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("McpOAuth parses manual callback URLs and 401 WWW-Authenticate scopes", () => {
    const params = McpOAuth.parseManualCallbackUrl("http://127.0.0.1:33418/callback?code=abc123&state=xyz", "xyz");
    expect(params.get("code")).toBe("abc123");
    expect(() =>
      McpOAuth.parseManualCallbackUrl("http://127.0.0.1:33418/callback?code=abc&state=wrong", "xyz"),
    ).toThrow("wrong state");
    expect(McpOAuth.challengeScopes('Bearer realm="mcp", scope="read:docs write:notes"')).toEqual([
      "read:docs",
      "write:notes",
    ]);
  });
});

describe("CodeSessionSearch", () => {
  test("ranks sessions using SQLite FTS5 and safely doubles embedded quotes", () => {
    const hits = CodeSessionSearch.search(
      [
        { id: "s1", name: "billing", modified: "2026-12-01", text: 'Stripe webhook retry logic for "invoice" billing' },
        { id: "s2", name: "ui", modified: "2026-12-02", text: "Button border radius and semantic theme tokens" },
      ],
      'webhook "invoice"',
      5,
    );
    expect(hits.length).toBe(1);
    expect(hits[0]?.id).toBe("s1");
  });
});
