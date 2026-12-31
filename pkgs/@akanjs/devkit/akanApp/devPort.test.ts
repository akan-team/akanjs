import { afterEach, describe, expect, test } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { LogControlSocket } from "akanjs/server/logging/logControlSocket";
import { LogHub } from "akanjs/server/logging/logHub";
import { tempDirs, writeText } from "../test/testHelpers";
import { CliError } from "../util/cliError";
import { DevPort } from "./devPort";

const makeRoot = tempDirs("akan-dev-port-");
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const serve = (fetch: (path: string) => Response | Promise<Response>, port = 0) => {
  const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: (req) => fetch(new URL(req.url).pathname) });
  stops.push(() => server.stop(true));
  return server;
};

const devServer = (info: object | null, status = "running", port = 0) =>
  serve((path) => {
    if (path === "/_akan/app/health") return Response.json({ status, pid: 4242 });
    if (path === "/_akan/app/info" && info) return Response.json(info);
    return new Response(null, { status: 404 });
  }, port);

const root = process.cwd();
const portOf = (port: number | undefined) => new DevPort({ PORT: String(port), AKAN_COMMAND_TYPE: "start" });
const shopIn = (workspaceRoot: string) => ({ name: "shop", workspace: { workspaceRoot } });

const refusalOf = async (port: number | undefined, workspaceRoot = root) => {
  try {
    await portOf(port).whenFreeFor(shopIn(workspaceRoot));
  } catch (error) {
    if (error instanceof CliError) return { exitCode: error.exitCode, message: error.message };
    throw error;
  }
  return null;
};

const freePort = () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = server;
  server.stop(true);
  return port;
};

describe("the port of akan start", () => {
  test("is free for a server to take right after the check, and none is checked where PORT names none", async () => {
    const port = freePort();
    expect(await refusalOf(port)).toBeNull();
    serve(() => new Response(), port);
    await new DevPort({}).whenFreeFor(shopIn(root));
  });

  test("held by a dev server of the same app and checkout ends the start with its URL and exit 4", async () => {
    const { port } = devServer({ appName: "shop", workspaceRoot: root });
    expect(await refusalOf(port)).toEqual({
      exitCode: 4,
      message: `shop already runs at http://localhost:${port} (pid 4242), so nothing was started. Use that server, or replace it with \`akan start shop --kill\`.`,
    });
  });

  test("held by another app's, another checkout's or an older dev server names it, and --kill", async () => {
    const takeOver = "Stop it (`akan start shop --kill` does), or give shop another port with AKAN_DEV_PORT.";
    const blog = devServer({ appName: "blog", workspaceRoot: root });
    expect(await refusalOf(blog.port)).toEqual({
      exitCode: 2,
      message: `Port ${blog.port} is held by the dev server of blog (pid 4242). ${takeOver}`,
    });
    const elsewhere = devServer({ appName: "shop", workspaceRoot: "/elsewhere/shop" });
    expect((await refusalOf(elsewhere.port))?.message).toBe(
      `Port ${elsewhere.port} is held by the dev server of shop in /elsewhere/shop (pid 4242). Give shop another port here with AKAN_DEV_PORT, or stop that one, which someone may be using (\`akan start shop --kill\` does).`,
    );
    const older = devServer(null);
    expect((await refusalOf(older.port))?.message).toBe(
      `Port ${older.port} is held by an akan dev server (pid 4242). ${takeOver}`,
    );
  });

  test("held by something else names the process, which --kill leaves alone", async () => {
    const child = Bun.spawn(
      [
        "bun",
        "-e",
        'const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("hi") }); console.log(s.port);',
      ],
      { stdout: "pipe" },
    );
    stops.push(() => child.kill());
    const { value } = await child.stdout.getReader().read();
    const port = Number(new TextDecoder().decode(value));
    const refused = await refusalOf(port);
    expect(refused?.exitCode).toBe(2);
    expect(refused?.message).toMatch(
      new RegExp(
        `^Port ${port} is held by (pid ${child.pid} \\(\\S+\\)|another program), which is no akan dev server\\. Stop it, or give shop another port with AKAN_DEV_PORT\\.$`,
      ),
    );
  });

  test("is refused to an app that runs on another one, which its start left for the next to read", async () => {
    const checkout = await makeRoot();
    const { port } = devServer({ appName: "shop", workspaceRoot: checkout });
    expect(await refusalOf(freePort(), checkout)).toBeNull();
    await portOf(port).rememberFor(shopIn(checkout));

    expect(await DevPort.runningOf(shopIn(checkout))).toEqual({ port: Number(port), pid: 4242 });
    const getDevPort = async () => 8285;
    expect(await DevPort.currentOf({ ...shopIn(checkout), getDevPort })).toBe(Number(port));
    expect(await DevPort.currentOf({ ...shopIn(await makeRoot()), getDevPort })).toBe(8285);
    expect(await refusalOf(freePort(), checkout)).toEqual({
      exitCode: 4,
      message: `shop already runs at http://localhost:${port} (pid 4242), so nothing was started. Use that server, or replace it with \`akan start shop --kill\`.`,
    });
  });

  test("is refused as well to an app that runs on every interface of this computer", async () => {
    const checkout = await makeRoot();
    const answers: { [path: string]: object } = {
      "/_akan/app/health": { status: "running", pid: 4242 },
      "/_akan/app/info": { appName: "shop", workspaceRoot: checkout },
    };
    const server = Bun.serve({ port: 0, fetch: (req) => Response.json(answers[new URL(req.url).pathname]) });
    stops.push(() => server.stop(true));
    const env = { PORT: String(server.port), AKAN_COMMAND_TYPE: "start", AKAN_LISTEN_HOST: "*" };
    await new DevPort(env).rememberFor(shopIn(checkout));

    expect(await refusalOf(freePort(), checkout)).toMatchObject({ exitCode: 4 });
  });

  test("is not refused for a last start that is over, or whose port another app, checkout or program has now", async () => {
    const checkout = await makeRoot();
    const lastRunAt = async (port: number | undefined) => {
      await portOf(port).rememberFor(shopIn(checkout));
      return await refusalOf(freePort(), checkout);
    };
    expect(await lastRunAt(freePort())).toBeNull();
    expect(await lastRunAt(devServer({ appName: "shop", workspaceRoot: checkout }, "stopping").port)).toBeNull();
    expect(await lastRunAt(devServer({ appName: "blog", workspaceRoot: checkout }).port)).toBeNull();
    expect(await lastRunAt(devServer({ appName: "shop", workspaceRoot: root }).port)).toBeNull();
    expect(await lastRunAt(devServer({ appName: "shop" }).port)).toBeNull();
    expect(await lastRunAt(serve(() => new Response("hi")).port)).toBeNull();
    await writeText(path.join(checkout, "local/apps/shop/runtime", DevPort.fileName), "half a wri");
    expect(await refusalOf(freePort(), checkout)).toBeNull();
  });

  test("tells an app that runs elsewhere where, also when another app has the port it would take now", async () => {
    const checkout = await makeRoot();
    const { port } = devServer({ appName: "shop", workspaceRoot: checkout });
    await portOf(port).rememberFor(shopIn(checkout));
    const blog = devServer({ appName: "blog", workspaceRoot: checkout });

    expect(await refusalOf(blog.port, checkout)).toEqual({
      exitCode: 4,
      message: expect.stringContaining(`shop already runs at http://localhost:${port}`),
    });
  });

  test("is refused to an app that runs on another one in an environment whose server names no checkout", async () => {
    const checkout = await makeRoot();
    const { port } = devServer({ appName: "shop", environment: "debug", operationMode: "cloud" });
    await portOf(port).rememberFor(shopIn(checkout));
    const logs = new LogControlSocket(new LogHub(), path.join(checkout, "local/apps/shop/runtime"));
    await logs.start();
    stops.push(() => logs.stop());

    expect(await refusalOf(freePort(), checkout)).toMatchObject({ exitCode: 4 });
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "lets an app start whose last port was written by another user",
    async () => {
      const checkout = await makeRoot();
      const file = path.join(checkout, "local/apps/shop/runtime", DevPort.fileName);
      await writeText(file, "8282\n");
      await chmod(file, 0o444);

      await expect(portOf(freePort()).rememberFor(shopIn(checkout))).resolves.toBeUndefined();
    },
  );

  test("asks the servers of this machine themselves, and never a proxy that says nothing", async () => {
    let asked = 0;
    const proxy = serve(() => {
      asked += 1;
      return new Promise<Response>(() => undefined);
    });
    //? On the process's own env: `fetch` reads its proxy there, and not from the copy that `isolateEnv` puts in place.
    const given = process.env.http_proxy;
    process.env.http_proxy = `http://127.0.0.1:${proxy.port}`;
    stops.push(() => {
      if (given === undefined) delete process.env.http_proxy;
      else process.env.http_proxy = given;
    });
    const checkout = await makeRoot();
    await portOf(freePort()).rememberFor(shopIn(checkout));
    expect(await DevPort.runningOf(shopIn(checkout))).toBeNull();

    const { port } = devServer({ appName: "shop", workspaceRoot: checkout });
    await portOf(port).rememberFor(shopIn(checkout));
    expect(await refusalOf(freePort(), checkout)).toMatchObject({ exitCode: 4 });
    expect(asked).toBe(0);
  });

  test("waits for a dev server that is stopping to let the port go", async () => {
    const leaving = devServer({ appName: "shop", workspaceRoot: root }, "stopping");
    setTimeout(() => leaving.stop(true), 300);
    expect(await refusalOf(leaving.port)).toBeNull();
  });
});
