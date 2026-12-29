import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "@akanjs/devkit/test/testHelpers";
import { codeAgentPresets } from "../wire";
import { McpClient } from "./McpClient";
import { McpServerConfig } from "./McpServerConfig";
import { McpToolPack } from "./McpToolPack";

const makeTempRoot = tempDirs("akan-mcp-lifetime-");

const serverSource = `
const cancelled = [];
const say = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const textOf = (text) => ({ content: [{ type: "text", text }] });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\\n"); at >= 0; at = buffer.indexOf("\\n")) {
    const { id, method, params } = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (method === "notifications/cancelled") cancelled.push(params.requestId);
    else if (method === "tools/list") say({ id, result: { tools: [] } });
    else if (method === "tools/call" && params.name === "cancelled") say({ id, result: textOf(JSON.stringify(cancelled)) });
    else if (method === "tools/call" && params.name === "crash") {
      console.error("lost the database, key was " + process.env.SERVER_KEY);
      process.exit(3);
    } else if (method === "tools/call" && params.name === "last words") {
      say({ id, result: textOf("done") });
      process.exit(0);
    } else if (method !== "tools/call" && id !== undefined) say({ id, result: {} });
  }
});
`;

//? Reads with `readSync`: a stdin that Bun itself is polling cannot be closed under it.
const deafServerSource = `
import { closeSync, readSync } from "node:fs";
const chunk = Buffer.alloc(4096);
let buffer = "";
for (let isDeaf = false; !isDeaf; ) {
  buffer += chunk.toString("utf8", 0, readSync(0, chunk));
  for (let at = buffer.indexOf("\\n"); at >= 0; at = buffer.indexOf("\\n")) {
    const { id, method, params } = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    isDeaf = method === "tools/call";
    if (isDeaf) closeSync(0);
    if (isDeaf && params.arguments.exitAfterMs) setTimeout(() => process.exit(4), params.arguments.exitAfterMs);
    if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: {} }));
  }
}
setInterval(() => {}, 1000);
`;

const startedClient = async (settings: { timeout?: number } = {}, source = serverSource) => {
  const file = path.join(await makeTempRoot(), "server.ts");
  await writeText(file, source);
  return await new McpClient({
    name: "tools",
    transport: "stdio",
    command: process.execPath,
    args: [file],
    env: { SERVER_KEY: "key-1234567890" },
    ...settings,
  }).connect();
};

describe("a stdio MCP server that ends", () => {
  test("before it answered fails the connect at once, with its exit code and what it said", async () => {
    const root = await makeTempRoot();
    const args = ["-e", 'console.error("cannot find module foo"); process.exit(1)'];
    const profile = codeAgentPresets.local(root);
    const notices: string[] = [];
    const started = performance.now();
    const pack = await McpToolPack.connect({
      workspaceRoot: root,
      profile: {
        ...profile,
        tools: { ...profile.tools, mcp: [{ name: "gone", transport: "stdio", command: process.execPath, args }] },
      },
      onNotice: (message) => notices.push(message),
    });
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(pack?.status[0]?.error).toContain("exited with code 1");
    expect(notices.join("\n")).toContain("cannot find module foo");
  }, 60_000);

  //? On Windows the pipe of a server that runs on stays open, so no write to it fails: the call ends at its time limit.
  const isPipeClosed = process.platform !== "win32";
  test.each([
    ["ends a moment later, with its exit code", { exitAfterMs: 300 }, "exited with code 4"],
    ...(isPipeClosed ? [["runs on, with what it no longer does", {}, "no longer reads what it is sent"] as const] : []),
  ] as const)(
    "and no longer reads fails the next call of a server that %s",
    async (_, args, reason) => {
      const client = await startedClient({}, deafServerSource);
      try {
        expect((await client.callTool("stop reading", args)).isError).toBe(false);
        const next = await client.callTool("anything", {});
        expect(next.isError).toBe(true);
        expect(next.text).toContain(reason);
      } finally {
        client.close();
      }
    },
    60_000,
  );

  test("fails the call it was on and every later one at once, without telling the values of its env", async () => {
    const client = await startedClient();
    try {
      const started = performance.now();
      const crashed = await client.callTool("crash", {});
      expect(crashed.isError).toBe(true);
      expect(crashed.text).toContain("exited with code 3");
      expect(crashed.text).toContain("lost the database");
      expect(crashed.text).not.toContain("key-1234567890");
      expect((await client.callTool("crash", {})).text).toContain("exited with code 3");
      await expect(client.listTools()).rejects.toThrow("exited with code 3");
      expect(performance.now() - started).toBeLessThan(10_000);
    } finally {
      client.close();
    }
  }, 120_000);

  test("right after its answer still has that answer read", async () => {
    const client = await startedClient();
    try {
      expect(await client.callTool("last words", {})).toEqual({ text: "done", isError: false });
    } finally {
      client.close();
    }
  }, 60_000);
});

describe("a slow MCP tool", () => {
  test("has the server's own time limit, after which the server is told the call is cancelled", async () => {
    const client = await startedClient({ timeout: 1_000 });
    try {
      const late = await client.callTool("slow", {});
      expect(late.isError).toBe(true);
      expect(late.text).toContain("timed out on tools/call");
      const { text } = await client.callTool("cancelled", {});
      expect(JSON.parse(text)).toEqual([expect.any(Number)]);
    } finally {
      client.close();
    }
  }, 60_000);

  test("ends with the turn that was interrupted, and the server is told", async () => {
    const client = await startedClient();
    try {
      const turn = new AbortController();
      const running = client.callTool("slow", {}, turn.signal);
      turn.abort();
      expect((await running).isError).toBe(true);
      expect(JSON.parse((await client.callTool("cancelled", {})).text)).toHaveLength(1);
    } finally {
      client.close();
    }
  }, 60_000);

  test("over HTTP is cancelled the same way", async () => {
    const cancelled: unknown[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        const { id, method, params } = (await request.json()) as { id?: number; method: string; params?: object };
        if (method === "tools/call") await new Promise(() => {});
        if (method === "notifications/cancelled") cancelled.push(params);
        return id === undefined
          ? new Response(null, { status: 202 })
          : Response.json({ jsonrpc: "2.0", id, result: {} });
      },
    });
    const url = `http://127.0.0.1:${server.port}/mcp`;
    try {
      const client = await new McpClient({ name: "web", transport: "http", url, timeout: 1_000 }).connect();
      expect((await client.callTool("slow", {})).text).toContain("timed out on tools/call");
      for (let tries = 0; !cancelled.length && tries < 100; tries += 1) await Bun.sleep(20);
      expect(cancelled).toEqual([expect.objectContaining({ requestId: expect.any(Number) })]);
    } finally {
      void server.stop(true);
    }
  }, 60_000);

  test("takes its limit from the server's entry in mcp.json, which has to be a time", async () => {
    const root = await makeTempRoot();
    const servers = { slow: { command: "a", timeout: 1_800_000 }, odd: { command: "b", timeout: "soon" } };
    await writeText(McpServerConfig.file(root), JSON.stringify({ mcpServers: servers }));
    const timeouts = McpServerConfig.read(root, ["workspace"]).map((ref) => [ref.name, ref.timeout]);
    expect(timeouts).toEqual([
      ["slow", 1_800_000],
      ["odd", undefined],
    ]);
  });
});

test("an answered call holds the process no longer", async () => {
  const root = await makeTempRoot();
  const file = path.join(root, "server.ts");
  await writeText(file, serverSource);
  const script = `
    import { McpClient } from ${JSON.stringify(path.join(import.meta.dir, "McpClient.ts"))};
    const ref = { name: "t", transport: "stdio", command: process.execPath, args: [${JSON.stringify(file)}] };
    const client = await new McpClient(ref).connect();
    await client.listTools();
    client.close();
  `;
  const started = performance.now();
  const proc = Bun.spawn([process.execPath, "-e", script], {
    cwd: import.meta.dir,
    stdout: "ignore",
    stderr: "inherit",
  });
  expect(await proc.exited).toBe(0);
  expect(performance.now() - started).toBeLessThan(15_000);
}, 60_000);
