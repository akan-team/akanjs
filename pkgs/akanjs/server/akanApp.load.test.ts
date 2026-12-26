import { afterEach, describe, expect, test } from "bun:test";
import { createConnection, type Socket } from "node:net";
import path from "node:path";
import { TestFolders } from "../test/testFolders";

//? Each gateway is a process of its own: Bun reads how many fetches it may run from the env it starts with, and a
//? gateway that is stopped by a signal must not be this one.
const fixture = path.join(import.meta.dir, "akanApp.load.fixture.ts");
const token = "akan-app-load-test-status-token-of-40-chars";
const authorized = { headers: { authorization: `Bearer ${token}` } };
const raised = { BUN_CONFIG_MAX_HTTP_REQUESTS: "65535" };
const stops: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
}, 15_000);

interface HealthChild {
  ready: boolean;
  status: string;
  pid: number;
  restartCount: number;
  lastRestartReason?: string;
}

const startGateway = async (env: Record<string, string>, replica = "2,0,0") => {
  const { dir: runtimeDir, remove } = TestFolders.make("akan-load");
  const main = `const { AkanApp } = await import(${JSON.stringify(path.join(import.meta.dir, "akanApp.ts"))});
const { ListeningPort } = await import(${JSON.stringify(path.join(import.meta.dir, "gateway/listeningPort.ts"))});
const app = new AkanApp(${JSON.stringify(fixture)}, { replica: ${JSON.stringify(replica)}, port: 0, wsBasePort: 0, runtimeDir: ${JSON.stringify(runtimeDir)} });
void app.start();
while (!ListeningPort.of(app)) await Bun.sleep(20);
process.send({ port: ListeningPort.of(app) });`;
  const { promise: listening, resolve: listens } = Promise.withResolvers<number>();
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", main], {
    cwd: import.meta.dir,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      NODE_ENV: "production",
      AKAN_LOG_TO_FILE: "false",
      AKAN_PUBLIC_APP_NAME: "load",
      AKAN_PUBLIC_REPO_NAME: "load",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      AKAN_PUBLIC_ENV: "debug",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_STATUS_TOKEN: token,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
    //? The gateway tells its host of a ready backend on the same channel.
    ipc: ({ port }: { port?: number }) => void (port && listens(port)),
  });
  const logged: string[] = [];
  const keep = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) logged.push(decoder.decode(chunk, { stream: true }));
  };
  void keep(proc.stdout);
  void keep(proc.stderr);
  stops.push(async () => {
    if (process.platform !== "win32") proc.kill("SIGCONT");
    proc.kill("SIGTERM");
    await Promise.race([proc.exited, Bun.sleep(8_000)]);
    proc.kill("SIGKILL");
    await remove();
  });
  const port = await listening;
  const url = (pathname: string) => `http://127.0.0.1:${port}${pathname}`;
  const children = async () =>
    ((await (await fetch(url("/_akan/app/health"), authorized)).json()) as { children: HealthChild[] }).children;
  const metrics = async () => {
    const headers = { ...authorized.headers, accept: "text/plain" };
    return await (await fetch(url("/_akan/app/metrics"), { headers })).text();
  };
  const wanted = replica.split(",").reduce((sum, count) => sum + Number(count), 0) - (env.HANG_IDX ? 1 : 0);
  while ((await children()).filter(({ ready }) => ready).length < wanted) await Bun.sleep(50);
  return { proc, port, url, children, metrics, log: () => logged.join("") };
};

type Gateway = Awaited<ReturnType<typeof startGateway>>;

const statusOf = async (gateway: Gateway, pathname: string, init?: RequestInit) => {
  const startedAt = performance.now();
  const res = await fetch(gateway.url(pathname), { ...init, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, body: await res.text(), ms: performance.now() - startedAt, headers: res.headers };
};

const tally = (statuses: number[]) => {
  const counts: Record<string, number> = {};
  for (const status of statuses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
};

/** `count` connections that say `request` and no more, each once the server took it: at its first byte, if it sends one. */
const occupy = async ({ port }: Gateway, count: number, request: string, isAnswered = true) => {
  const sockets: Socket[] = [];
  await Promise.all(
    Array.from({ length: count }, async (_, idx) => {
      await Bun.sleep(Math.floor(idx / 50) * 20);
      const { promise, resolve } = Promise.withResolvers<void>();
      const socket = createConnection({ host: "127.0.0.1", port }, () => {
        socket.write(request);
        if (!isAnswered) resolve();
      });
      socket.once("data", () => resolve());
      socket.on("error", () => resolve());
      sockets.push(socket);
      await promise;
    }),
  );
  return () => {
    for (const socket of sockets) socket.destroy();
  };
};

//? Over plain sockets: a fetch of this process would wait for one of the 256 Bun lets it run at once.
const askAtOnce = async ({ port }: Gateway, count: number, method: "GET" | "POST", pathname: string) =>
  await Promise.all(
    Array.from({ length: count }, async () => {
      const { promise, resolve } = Promise.withResolvers<{ status: number; answer: string }>();
      let answer = "";
      const socket = createConnection({ host: "127.0.0.1", port }, () => {
        const headers = ["Host: localhost", "Connection: close", ...(method === "POST" ? ["Content-Length: 1"] : [])];
        socket.write(
          `${[`${method} ${pathname} HTTP/1.1`, ...headers].join("\r\n")}\r\n\r\n${method === "POST" ? "x" : ""}`,
        );
      });
      socket.on("data", (chunk) => {
        answer += chunk.toString("latin1");
      });
      socket.on("error", () => undefined);
      socket.on("close", () => resolve({ status: Number(answer.slice(9, 12)), answer }));
      return await promise;
    }),
  );

const holdWith = (headers: Record<string, string>) =>
  ["GET /hold HTTP/1.1", "Host: localhost", ...Object.entries(headers).map((pair) => pair.join(": ")), "", ""].join(
    "\r\n",
  );
const hold = holdWith({});
//? Windows refuses a connection once about 200 wait to be taken; elsewhere the caller's system tries again by itself.
const atOnce = process.platform === "win32" ? 150 : 350;
const until = async (is: () => Promise<boolean> | boolean, ms = 10_000) => {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (await is()) return true;
    await Bun.sleep(50);
  }
  return false;
};

describe("a gateway under load", () => {
  test("goes on answering beside hundreds of requests that do not end, and answers hundreds of pages at once", async () => {
    const gateway = await startGateway({ ...raised, AKAN_MAX_OPEN_REQUESTS: "1500" });
    const halfSent = "POST /echo HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n{";
    const letGo = [await occupy(gateway, 350, hold), await occupy(gateway, 350, halfSent, false)];
    expect(await statusOf(gateway, "/data")).toMatchObject({ status: 200, body: "data" });
    expect(await gateway.metrics()).toMatch(/^akan_gateway_open_requests 350$/m);
    for (const leave of letGo) leave();
    expect(await until(async () => /^akan_gateway_open_requests 0$/m.test(await gateway.metrics()))).toBe(true);

    const pages = await askAtOnce(gateway, atOnce, "GET", `/page?port=${gateway.port}&ms=400`);
    expect(tally(pages.map(({ status }) => status))).toEqual({ 200: atOnce });
    expect(pages.filter(({ answer }) => !answer.includes("page with 200 data"))).toEqual([]);
  }, 60_000);

  test("past its limit refuses at once and says so, while a page it took still reads its own server", async () => {
    const env = { ...raised, AKAN_MAX_OPEN_REQUESTS: "20", AKAN_MAX_OPEN_REQUESTS_PER_IP: "off" };
    const gateway = await startGateway({ ...env, HANG_IDX: "1" });
    const letGo = await occupy(gateway, 19, hold);
    const page = statusOf(gateway, `/page?port=${gateway.port}&ms=3000`);
    expect(await until(async () => /^akan_gateway_open_requests 20$/m.test(await gateway.metrics()))).toBe(true);
    const refused = await statusOf(gateway, "/data", { headers: { accept: "application/json" } });
    expect(refused).toMatchObject({ status: 503 });
    expect(refused.ms).toBeLessThan(1_000);
    expect(refused.headers.get("retry-after")).toBe("1");
    expect(JSON.parse(refused.body)).toMatchObject({ error: "base.error.serverUnavailable", statusCode: 503 });
    expect(await page).toMatchObject({ status: 200, body: "page with 200 data" });
    letGo();

    const scrape = await gateway.metrics();
    expect(scrape).toMatch(/^akan_gateway_failures_total\{reason="limit",status_class="5xx"\} 1$/m);
    expect(scrape).toMatch(/^akan_gateway_open_requests_limit 20$/m);
    expect(scrape).toMatch(/^akan_replicas 2$/m);
    expect(scrape).toMatch(/^akan_replicas_ready 1$/m);
    const statuses = async () => (await gateway.children()).map(({ status }) => status).join();
    expect(await until(async () => (await statuses()) === "healthy,starting")).toBe(true);
    expect(gateway.log()).toContain("The gateway refused 1 limit request(s)");
  }, 30_000);

  test("sends a bounded number of downloads nobody reads, and goes on answering everybody else", async () => {
    const env = { ...raised, AKAN_MEMORY_LIMIT: "256mb", AKAN_MAX_OPEN_REQUESTS_PER_IP: "off" };
    const gateway = await startGateway(env);
    const silent = Array.from({ length: 60 }, () => {
      const socket = createConnection({ host: "127.0.0.1", port: gateway.port }, () =>
        socket.write("GET /download HTTP/1.1\r\nHost: localhost\r\n\r\n"),
      );
      socket.on("error", () => undefined);
      socket.once("data", () => socket.pause());
      return socket;
    });
    expect(await until(async () => /^akan_gateway_waiting_answers 32$/m.test(await gateway.metrics()))).toBe(true);
    expect(await gateway.metrics()).toMatch(/^akan_gateway_answer_places 16$/m);
    expect(await until(async () => /^akan_gateway_open_requests 48$/m.test(await gateway.metrics()))).toBe(true);

    const small = await Promise.all(Array.from({ length: 100 }, () => statusOf(gateway, "/data")));
    expect(tally(small.map(({ status }) => status))).toEqual({ 200: 100 });

    for (const socket of silent) socket.destroy();
    expect(await until(async () => /^akan_gateway_answer_places 0$/m.test(await gateway.metrics()))).toBe(true);
    const whole = await (await fetch(gateway.url("/download"))).arrayBuffer();
    expect(whole.byteLength).toBe(64 * 1024 * 1024);
  }, 40_000);

  test("counts a caller by its address whatever request it names, also behind a proxy on this machine", async () => {
    const gateway = await startGateway({ ...raised, AKAN_MAX_OPEN_REQUESTS: "40" });
    const caller = { "x-forwarded-for": "203.0.113.5" };
    const first = await fetch(gateway.url("/hold"), { headers: caller });
    const id = first.headers.get("x-request-id") ?? "";
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const naming = {
      "x-request-id": id,
      traceparent: `00-${id}-00f067aa0ba902b7-01`,
      "x-akan-trace-link": id,
      "x-akan-own-call": `${id}.${"A".repeat(43)}`,
    };
    const letGo = await occupy(gateway, 100, holdWith({ ...caller, ...naming }));
    expect(await gateway.metrics()).toMatch(/^akan_gateway_open_requests 20$/m);
    const other = await statusOf(gateway, "/data", { headers: { "x-forwarded-for": "198.51.100.9" } });
    expect(other).toMatchObject({ status: 200, body: "data" });
    letGo();
    await first.body?.cancel();
  }, 30_000);

  test("started without Bun's cap raised, keeps under it, warns, and leaves no caller waiting", async () => {
    const gateway = await startGateway({});
    const asked = await askAtOnce(gateway, 400, "GET", "/late?ms=1500");
    const { 200: answered = 0, 429: overShare = 0, ...rest } = tally(asked.map(({ status }) => status));
    expect(rest).toEqual({});
    expect(answered).toBeGreaterThanOrEqual(60);
    expect(answered + overShare).toBe(400);
    expect(gateway.log()).toContain("holds 120 requests at once");
  }, 30_000);

  test("waits for a replica whose queue is full while it computes, and restarts nothing", async () => {
    const env = { ...raised, AKAN_MAX_OPEN_REQUESTS: "4000", AKAN_MAX_OPEN_REQUESTS_PER_IP: "off" };
    const gateway = await startGateway(env, "1,0,0");
    const [before] = await gateway.children();
    const blocked = statusOf(gateway, "/block?ms=1500");
    await Bun.sleep(100);
    //? More than the queue of a listener on macOS (128) and the one Bun asks for on Linux (512) hold.
    const asked = await askAtOnce(gateway, 900, "POST", "/data");
    expect(tally(asked.map(({ status }) => status))).toEqual({ 200: 900 });
    expect((await blocked).status).toBe(200);
    expect(await gateway.children()).toEqual([expect.objectContaining({ pid: before?.pid, restartCount: 0 })]);
  }, 40_000);

  test("relays an answer that takes longer than Bun's own fetch would wait", async () => {
    const gateway = await startGateway({ ...raised, BUN_CONFIG_HTTP_IDLE_TIMEOUT: "2" });
    expect(await statusOf(gateway, "/late?ms=9000", { method: "POST", body: "{}" })).toMatchObject({
      status: 200,
      body: "late",
    });
  }, 30_000);

  test("logs an answer its replica cut as one line, keeps ndjson whole, and tells the reason of the restart", async () => {
    const gateway = await startGateway({ ...raised, AKAN_LOG_FORMAT: "ndjson" }, "1,0,0");
    const res = await fetch(gateway.url("/cut"));
    await expect(res.text()).rejects.toThrow();
    expect(await until(async () => (await gateway.children())[0]?.restartCount === 1)).toBe(true);
    expect((await gateway.children())[0]?.lastRestartReason).toStartWith("exit:");
    expect(await gateway.metrics()).toMatch(
      /^akan_gateway_failures_total\{reason="answer_cut",status_class="2xx"\} 1$/m,
    );

    const lines = gateway.log().split("\n").filter(Boolean);
    const cut = lines.filter((line) => line.includes("The answer to GET /cut was cut short"));
    expect(cut).toHaveLength(1);
    expect(lines.filter((line) => !line.startsWith("{"))).toEqual([]);
  }, 30_000);

  //? Windows has no signal that stops a process and lets it go on.
  test.skipIf(process.platform === "win32")(
    "restarts no replica after the gateway itself was stopped for longer than the health limit",
    async () => {
      const gateway = await startGateway(raised);
      const before = await gateway.children();
      gateway.proc.kill("SIGSTOP");
      await Bun.sleep(7_000);
      gateway.proc.kill("SIGCONT");
      await Bun.sleep(2_500);
      const after = await gateway.children();
      expect(after.map(({ pid, restartCount }) => ({ pid, restartCount }))).toEqual(
        before.map(({ pid }) => ({ pid, restartCount: 0 })),
      );
    },
    40_000,
  );

  test.skipIf(process.platform === "win32")(
    "restarts a replica that stopped answering, and names that as the reason",
    async () => {
      const gateway = await startGateway(raised);
      const [stuck, other] = await gateway.children();
      if (!stuck || !other) throw new Error("no replicas");
      process.kill(stuck.pid, "SIGSTOP");
      expect(await until(async () => (await gateway.children())[0]?.restartCount === 1, 12_000)).toBe(true);
      process.kill(stuck.pid, "SIGKILL");
      expect(await until(async () => (await gateway.children())[0]?.ready === true, 12_000)).toBe(true);
      const [restarted, kept] = await gateway.children();
      expect(restarted?.lastRestartReason).toBe("health-timeout");
      expect(kept).toMatchObject({ pid: other.pid, restartCount: 0 });
    },
    40_000,
  );
});
