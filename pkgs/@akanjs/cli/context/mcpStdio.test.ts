import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { createTempApp, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";

const track = tempRoots();
const servers: Bun.Subprocess[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.kill();
});

interface Answer {
  id: number | string | null;
  result?: { [key: string]: unknown; content?: { text: string }[]; isError?: boolean };
  error?: { code: number; message: string };
}

const workspaceOf = async () => {
  const { root, app } = track(await createTempApp("demo"));
  await writeText(path.join(root, "package.json"), '{ "name": "repo", "version": "1.0.0" }\n');
  await writeText(path.join(root, "tsconfig.json"), "{}\n");
  return { root, app };
};

const spawnCli = async (root: string, ...args: string[]) => {
  const entry = path.join(root, "cli.ts");
  await writeText(
    entry,
    [
      `import { runCommands } from ${JSON.stringify(Bun.resolveSync("@akanjs/devkit/command", import.meta.dir))};`,
      `import { ContextCommand } from ${JSON.stringify(path.join(import.meta.dir, "context.command.ts"))};`,
      "await runCommands(ContextCommand);",
      "",
    ].join("\n"),
  );
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_")));
  const server = Bun.spawn(["bun", entry, ...args], {
    cwd: root,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...env, HOME: path.join(root, "home"), GIT_CEILING_DIRECTORIES: path.dirname(root) },
  });
  servers.push(server);
  return server;
};

const outputOf = async (proc: Bun.Subprocess<"pipe", "pipe", "pipe">) => {
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
};

const talkingConfig = 'console.log("the config says hello");\nexport default {};\n';

const startMcp = async (root: string, ...args: string[]) => {
  const server = await spawnCli(root, "mcp", ...args);
  const stderr = new Response(server.stderr).text();
  const lines: string[] = [];
  let heard = Promise.withResolvers<void>();
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of server.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      lines.push(...whole);
      heard.resolve();
      heard = Promise.withResolvers<void>();
    }
    if (buffer) lines.push(buffer);
  })();
  const write = async (bytes: string | Uint8Array) => {
    server.stdin.write(bytes);
    await server.stdin.flush();
  };
  const answers = () =>
    lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Answer];
      } catch {
        return [];
      }
    });
  return {
    lines,
    write,
    send: async (id: number, method: string, params: object = {}) =>
      await write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`),
    order: () => answers().map((answer) => answer.id),
    //? A tool that writes files takes 7 to 14 s on a CI machine with Windows.
    answerTo: async (id: number | null, timeoutMs = 50_000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const answer = answers().find((each) => each.id === id);
        if (answer) return answer;
        if (Date.now() > deadline) throw new Error(`no answer to ${id}; stdout so far:\n${lines.join("\n")}`);
        await Promise.race([heard.promise, Bun.sleep(100)]);
      }
    },
    end: async () => {
      server.stdin.end();
      const code = await server.exited;
      await reading;
      return { code, stderr: await stderr };
    },
  };
};

const request = (id: number, uri: string) =>
  new TextEncoder().encode(
    `${JSON.stringify({ jsonrpc: "2.0", id, method: "resources/read", params: { uri: `akan://${uri}` } })}\n`,
  );

describe("akan mcp over a pipe", () => {
  test("writes nothing but protocol lines to stdout while a tool writes files, and logs them to stderr", async () => {
    const { root, app } = await workspaceOf();
    await writeText(path.join(app.cwdPath, "akan.config.ts"), talkingConfig);
    const mcp = await startMcp(root, "--mode", "apply");
    await mcp.send(1, "tools/call", {
      name: "plan_workflow",
      arguments: { workflow: "create-module", inputs: { app: "demo", module: "coupon" } },
    });
    const planned = await mcp.answerTo(1);
    const planPath = JSON.parse(planned.result?.content?.[0]?.text ?? "{}").planPath as string;
    await mcp.send(2, "tools/call", { name: "apply_workflow", arguments: { planPath } });
    await mcp.answerTo(2);
    const { stderr } = await mcp.end();

    expect(mcp.lines.filter((line) => !line.startsWith('{"jsonrpc":"2.0"'))).toEqual([]);
    expect(stderr).toContain("File Create: ");
    expect(await Bun.file(path.join(app.cwdPath, "lib/coupon/coupon.constant.ts")).exists()).toBe(true);
  }, 60_000);

  test("reads a Korean argument whose character is cut by a chunk, a halved request and two in one chunk", async () => {
    const { root } = await workspaceOf();
    const mcp = await startMcp(root);
    //? Bytes written before the server reads arrive as one chunk, whole again.
    await mcp.send(9, "resources/list");
    await mcp.answerTo(9);
    const korean = request(1, "가나다");
    const cut = korean.findIndex((byte) => byte > 127) + 1;
    await mcp.write(korean.slice(0, cut));
    await Bun.sleep(200);
    await mcp.write(korean.slice(cut));
    expect((await mcp.answerTo(1)).error?.message).toBe("Unknown resource: akan://가나다");

    const two = Buffer.concat([request(2, "둘"), request(3, "셋")]);
    await mcp.write(two);
    expect((await mcp.answerTo(2)).error?.message).toBe("Unknown resource: akan://둘");
    expect((await mcp.answerTo(3)).error?.message).toBe("Unknown resource: akan://셋");
    expect((await mcp.end()).code).toBe(0);
  }, 60_000);

  test("answers a ping with an empty result at once, even while a tool call runs", async () => {
    const { root } = await workspaceOf();
    const mcp = await startMcp(root);
    await mcp.send(1, "ping");
    expect(await mcp.answerTo(1)).toEqual({ jsonrpc: "2.0", id: 1, result: {} } as Answer);

    const call = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_workspace_summary" } };
    const ping = { jsonrpc: "2.0", id: 3, method: "ping" };
    const silent = { jsonrpc: "2.0", method: "ping" };
    await mcp.write([call, ping, silent].map((each) => `${JSON.stringify(each)}\n`).join(""));
    await mcp.answerTo(2);
    expect(mcp.order()).toEqual([1, 3, 2]);
    await mcp.end();
  }, 60_000);

  test("answers what it cannot read, keeps serving, and finishes the calls it took when stdin closes", async () => {
    const { root } = await workspaceOf();
    const mcp = await startMcp(root);
    await mcp.write("{ not json\n\n");
    expect((await mcp.answerTo(null)).error?.code).toBe(-32700);
    await mcp.send(1, "nope");
    expect((await mcp.answerTo(1)).error).toEqual({ code: -32601, message: "Unknown method: nope" });
    await mcp.send(2, "tools/call", { name: "get_workspace_summary" });
    const { code } = await mcp.end();
    expect(code).toBe(0);
    expect(mcp.order()).toEqual([null, 1, 2]);
  }, 60_000);

  test("says on stderr why it did not start", async () => {
    const { root } = await workspaceOf();
    const { stdout, stderr, code } = await outputOf(await spawnCli(root, "mcp", "--mode", "everything"));
    expect({ stdout, code }).toEqual({ stdout: "", code: 2 });
    expect(stderr).toContain("option '--mode' argument 'everything' is invalid");
  }, 60_000);
});

test("akan mcp-call prints the tool's JSON alone on stdout, and logs what the tool writes to stderr", async () => {
  const { root, app } = await workspaceOf();
  await writeText(path.join(app.cwdPath, "akan.config.ts"), talkingConfig);
  const call = async (tool: string, args: object) => {
    const words = ["mcp-call", tool, "--mode", "apply", "--args", JSON.stringify(args)];
    const { stdout, stderr } = await outputOf(await spawnCli(root, ...words));
    return { answer: JSON.parse(stdout) as { planPath?: string }, stderr };
  };
  const inputs = { app: "demo", module: "coupon" };
  const { planPath } = (await call("plan_workflow", { workflow: "create-module", inputs })).answer;
  expect((await call("apply_workflow", { planPath })).stderr).toContain("File Create: ");
}, 60_000);
