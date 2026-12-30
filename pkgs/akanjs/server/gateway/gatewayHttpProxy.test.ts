import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger, type LogRecord, TrustedProxy } from "akanjs/common";
import { enclosedCallContract } from "../../common/enclosedCall";
import { RestartSchedule } from "../../common/restartSchedule";
import { TestFolders } from "../../test/testFolders";
import { AKAN_CHILD_HOST } from "../akanAppHeaders";
import { ServerLimits } from "../routing/serverLimits";
import type { ChildSupervisor } from "./childSupervisor";
import { GatewayAnswers } from "./gatewayAnswers";
import { type ChildState, GatewayChildren } from "./gatewayChildren";
import { GatewayConfig } from "./gatewayConfig";
import { GatewayHttpProxy } from "./gatewayHttpProxy";
import type { GatewayStatus } from "./gatewayStatus";
import type { GatewayWsData } from "./gatewayWebSocketRelay";
import { OpenRequests } from "./openRequests";

const roots: string[] = [];
const upstreams: { stop: (closeActive?: boolean) => void }[] = [];

afterEach(async () => {
  for (const upstream of upstreams.splice(0)) upstream.stop(true);
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const server = { requestIP: () => null } as unknown as Bun.Server<GatewayWsData>;

type Places = ConstructorParameters<typeof OpenRequests>[0];
type Listen = (socketPath: string) => { stop: (closeActive?: boolean) => void };

const proxyToReplica = async (listen: Listen, realLogger?: Logger) => await proxyToReplicas([listen], realLogger);

/** A replica given as `null` died without the gateway knowing: its socket file is gone. */
const proxyToReplicas = async (listens: (Listen | null)[], realLogger?: Logger, places: Partial<Places> = {}) => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-proxy-"));
  roots.push(root);
  const warnings: string[] = [];
  const dials: string[] = [];
  const logger =
    realLogger ?? ({ warn: (message: string) => warnings.push(message), error: () => undefined } as unknown as Logger);
  const config = new GatewayConfig(path.join(root, "server.ts"), { replica: 1, runtimeDir: root, port: 0 });
  const children = new GatewayChildren(logger);
  for (const [idx, listen] of listens.entries()) {
    const socketPath = path.join(root, `replica-${idx}.sock`);
    if (listen) upstreams.push(listen(socketPath));
    children.set(idx, {
      idx,
      role: "all",
      proc: { killed: false } as unknown as ChildState["proc"],
      ready: true,
      status: "ready",
      upstream: { type: "unix", socketPath },
      metrics: {},
      restart: new RestartSchedule(config.childRestartPolicy),
      restartCount: 0,
      restartPending: false,
      unansweredPings: 0,
      startedAtMono: 0,
      slowStartWarnings: 0,
    });
  }
  const supervisor = {
    dialRefused: (child: ChildState, _proc: unknown, { isGone }: { isGone: boolean }) => {
      dials.push(isGone ? "gone" : "refused");
      if (!isGone) return;
      child.ready = false;
      child.upstream = undefined;
      children.invalidateFederation();
    },
    dialAnswered: () => undefined,
    crashLoopDetail: () => null,
  } as unknown as ChildSupervisor;
  const status = { recordProxyHop: () => undefined } as unknown as GatewayStatus;
  const open = new OpenRequests({ limit: 100, perAddress: "share", ...places });
  const answers = new GatewayAnswers(logger);
  const limits = new ServerLimits();
  const proxy = new GatewayHttpProxy({ config, children, supervisor, status, limits, open, answers, logger });
  return { proxy, warnings, dials, open, answers, artifactDir: config.artifactDir };
};

describe("GatewayHttpProxy", () => {
  test("answers a replica that closes the connection mid-request with a 502, and restarts nothing", async () => {
    const { proxy, warnings, dials } = await proxyToReplica((socketPath) =>
      Bun.listen({ unix: socketPath, socket: { data: (socket) => void socket.end() } }),
    );

    const page = await proxy.proxyHttp(
      new Request("http://localhost/orders", { headers: { accept: "text/html" } }),
      server,
    );
    const api = await proxy.proxyHttp(new Request("http://localhost/api/orders"), server);

    expect(page.status).toBe(502);
    expect(await page.text()).toContain("Backend dropped the connection");
    expect(api.status).toBe(502);
    expect(await api.text()).toBe("The replica closed the connection before it finished answering.");
    expect(dials).toEqual([]);
    expect(warnings).toEqual([
      "Child 0/all closed the connection mid-request (GET /orders)",
      "Child 0/all closed the connection mid-request (GET /api/orders)",
    ]);
  });

  test("serves the files beside a stylesheet as what they are, and a font to any origin", async () => {
    const { proxy, artifactDir } = await proxyToReplicas([]);
    for (const name of ["root-abc.css", "layers-abc.png", "icons-abc.woff2"])
      await Bun.write(path.join(artifactDir, "styles", name), name);
    const headersOf = async (name: string) => {
      const url = new URL(`http://localhost/_akan/styles/${name}`);
      const res = await proxy.serveImmutableArtifact(new Request(url), url);
      return [res?.headers.get("Content-Type"), res?.headers.get("Access-Control-Allow-Origin")];
    };
    expect(await headersOf("root-abc.css")).toEqual(["text/css;charset=utf-8", null]);
    expect(await headersOf("layers-abc.png")).toEqual(["image/png", null]);
    expect(await headersOf("icons-abc.woff2")).toEqual(["font/woff2", "*"]);
  });

  test("leaves a built file its folder lacks to a replica, which may know the version that has it", async () => {
    const { proxy, artifactDir } = await proxyToReplicas([]);
    await Bun.write(path.join(artifactDir, "client/own-abc.js"), "1");
    const answerTo = async (name: string) => {
      const url = new URL(`http://localhost/_akan/client/${name}`);
      return (await proxy.serveImmutableArtifact(new Request(url), url))?.status ?? null;
    };
    expect(await answerTo("own-abc.js")).toBe(200);
    expect(await answerTo("of-another-version-abc.js")).toBeNull();
    expect(await answerTo("..%2Fbase-artifact.json")).toBe(404);
  });

  describe("with a second replica", () => {
    const answers =
      (seen: string[] = []): Listen =>
      (socketPath) =>
        Bun.serve({
          unix: socketPath,
          fetch: async (req) => {
            seen.push(req.method);
            return new Response(`${req.method} ${await req.text()}`);
          },
        });
    const hangsUp =
      (asked: string[]): Listen =>
      (socketPath) =>
        Bun.listen({
          unix: socketPath,
          socket: {
            data: (socket, data) => {
              asked.push(data.toString().split(" ")[0] ?? "");
              socket.end();
            },
          },
        });
    //? Through a server: only a request Bun received keeps its body when the connection to a replica fails.
    const ask = async (proxy: GatewayHttpProxy, init?: RequestInit, address = "/api/orders") => {
      const gateway = Bun.serve<GatewayWsData>({
        port: 0,
        fetch: async (req, server) => await proxy.proxyHttp(req, server),
        websocket: { message: () => undefined },
      });
      upstreams.push(gateway);
      return await fetch(new URL(address, gateway.url), init);
    };

    test("sends a request whose replica is gone to the other one, a write with its body too", async () => {
      const read = await proxyToReplicas([null, answers()]);
      const write = await proxyToReplicas([null, answers()]);
      const readAnswer = await ask(read.proxy);
      const writeAnswer = await ask(write.proxy, { method: "POST", body: "one order" });

      expect([readAnswer.status, await readAnswer.text()]).toEqual([200, "GET "]);
      expect([writeAnswer.status, await writeAnswer.text()]).toEqual([200, "POST one order"]);
      //? Windows says "refused" of a socket file that is not there, so the supervisor waits for more of them there.
      const said = process.platform === "win32" ? "refused" : "gone";
      expect([...read.dials, ...write.dials]).toEqual([said, said]);
    });

    test("asks it again for a read whose replica hung up, and never for a write", async () => {
      const seen: string[] = [];
      const read = await proxyToReplicas([hangsUp([]), answers(seen)]);
      const write = await proxyToReplicas([hangsUp([]), answers(seen)]);
      expect((await ask(read.proxy)).status).toBe(200);
      expect((await ask(write.proxy, { method: "POST", body: "one order" })).status).toBe(502);
      expect(seen).toEqual(["GET"]);
    });

    test("asks it again, text and all, for a read enclosed in a POST, and not for a write in one", async () => {
      const enclosed = async (method: string) => {
        const { proxy } = await proxyToReplicas([hangsUp([]), answers()]);
        const headers = { "content-type": enclosedCallContract.type };
        const answer = await ask(proxy, { method: "POST", headers, body: "a call" }, callAt(method));
        return [answer.status, await answer.text()];
      };
      const callAt = (method: string) => enclosedCallContract.addressOf("/api", method, "/api/orders");
      expect(await enclosed("GET")).toEqual([200, "POST a call"]);
      expect((await enclosed("POST"))[0]).toBe(502);
    });

    test("asks no write again whose own path holds an enclosed read's address", async () => {
      const { proxy } = await proxyToReplicas([hangsUp([]), answers()]);
      const init = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
      expect((await ask(proxy, init, "/api/files/_akan/call/GET/notes.txt")).status).toBe(502);
    });

    test("gives up on a read that a second replica hangs up on, leaving the third alone", async () => {
      const asked: string[] = [];
      const { proxy } = await proxyToReplicas([hangsUp(asked), hangsUp(asked), hangsUp(asked)]);
      expect((await ask(proxy)).status).toBe(502);
      expect(asked).toEqual(["GET", "GET"]);
    });
  });

  describe("with one place for a long answer, and two to wait for it", () => {
    const parts = (type: string, count: number) => {
      let sent = 0;
      const pull = (controller: ReadableStreamDefaultController<Uint8Array>) => {
        if (sent++ < count) controller.enqueue(new Uint8Array(100_000));
        else if (type !== "text/event-stream") controller.close();
      };
      return new Response(new ReadableStream({ pull }), { headers: { "content-type": type } });
    };
    const replica: Listen = (socketPath) =>
      Bun.serve({
        unix: socketPath,
        fetch: (req) => {
          const { pathname } = new URL(req.url);
          if (pathname === "/stream") return parts("application/octet-stream", 20);
          if (pathname.endsWith("/file")) return new Response(new Uint8Array(2_000_000));
          return pathname === "/events" ? parts("text/event-stream", 5) : parts("text/plain", 0);
        },
      } as Bun.Serve.Options<undefined>);
    const start = async () => {
      const { proxy, warnings, open } = await proxyToReplicas([replica], undefined, { sending: 1 });
      const { sending } = open;
      const ask = async (pathname: string, method = "GET") =>
        await proxy.proxyHttp(new Request(`http://localhost${pathname}`, { method }), server);
      const reader = async (pathname: string) => ((await ask(pathname)).body as ReadableStream<Uint8Array>).getReader();
      const rest = async (from: Awaited<ReturnType<typeof reader>>) => {
        for (let bytes = 0; ;) {
          const { done, value } = await from.read();
          if (done) return bytes;
          bytes += value.byteLength;
        }
      };
      const first = await reader("/stream");
      let begun = 0;
      while (!sending.count) begun += (await first.read()).value?.byteLength ?? 0;
      const next = await reader("/stream");
      const nextRest = rest(next);
      while (!sending.waiting) await Bun.sleep(5);
      return { proxy, ask, reader, rest, warnings, open, sending, first, begun, next, nextRest };
    };

    test("has the next one wait until the first is over, while short ones, events and writes go on", async () => {
      const { ask, reader, rest, open, sending, first, begun, nextRest } = await start();
      expect(await rest(await reader("/short"))).toBe(0);
      expect((await (await ask("/stream", "POST")).arrayBuffer()).byteLength).toBe(2_000_000);
      const events = await reader("/events");
      await events.read();
      expect([open.count, sending.count, sending.waiting]).toEqual([3, 1, 1]);
      await events.cancel();

      expect(begun + (await rest(first))).toBe(2_000_000);
      expect(await nextRest).toBe(2_000_000);
      expect([open.count, sending.count, sending.waiting]).toEqual([0, 0, 0]);
    });

    const enclosed = enclosedCallContract.seal({ headers: {}, body: "" });
    test.each<[string, string, RequestInit]>([
      ["by itself", "/file", {}],
      [
        "enclosed in a POST",
        enclosedCallContract.addressOf("", "GET", "/file"),
        {
          method: "POST",
          headers: { origin: "app://localhost", "content-type": enclosedCallContract.type },
          body: enclosed,
        },
      ],
    ])("has a long read wait that comes %s", async (_, address, init) => {
      const { proxy, sending, first, next } = await start();
      const answer = await proxy.proxyHttp(new Request(`http://localhost${address}`, init), server);
      expect([sending.count, sending.waiting]).toEqual([1, 2]);
      await Promise.all([first.cancel(), next.cancel(), answer.body?.cancel()]);
    });

    test("says busy to one that declares its length, and cuts one that proves long, while all are taken", async () => {
      const { ask, reader, rest, warnings, open, sending } = await start();
      void rest(await reader("/stream"));
      while (sending.waiting < 2) await Bun.sleep(5);
      const refused = await ask("/file");
      expect([refused.status, refused.headers.get("retry-after")]).toEqual([503, "1"]);
      expect(await refused.text()).toContain("as many long answers as it takes");
      expect(await rest(await reader("/stream")).catch(() => "cut")).toBe("cut");
      expect(warnings.at(-1)).toContain(
        "The answer to GET /stream was cut short: as many long answers wait for a place as may",
      );
      expect([open.count, sending.count, sending.waiting]).toEqual([3, 1, 2]);
    });

    test("forgets a caller who leaves, with a place or while it waits for one", async () => {
      const { open, sending, first, next, nextRest } = await start();
      await next.cancel();
      expect(await nextRest).toBeLessThan(2_000_000);
      expect([open.count, sending.count, sending.waiting]).toEqual([1, 1, 0]);
      await first.cancel();
      expect([open.count, sending.count]).toEqual([0, 0]);
    });
  });

  test("turns a redirect to the replica's own host into a path, and passes any other Location as it came", async () => {
    const locations: Record<string, string> = {
      "/internal": `http://${AKAN_CHILD_HOST}/signin?next=%2Forders#form`,
      "/external": "https://accounts.example.com/authorize?client=app",
      "/relative": "/signin?next=%2Forders",
    };
    const { proxy } = await proxyToReplica((socketPath) =>
      Bun.serve({
        unix: socketPath,
        fetch: (req) =>
          new Response(null, { status: 302, headers: { location: locations[new URL(req.url).pathname] ?? "/" } }),
      }),
    );
    const locationOf = async (pathname: string) =>
      (await proxy.proxyHttp(new Request(`http://localhost${pathname}`), server)).headers.get("location");

    expect(await locationOf("/internal")).toBe("/signin?next=%2Forders#form");
    expect(await locationOf("/external")).toBe("https://accounts.example.com/authorize?client=app");
    expect(await locationOf("/relative")).toBe("/signin?next=%2Forders");
  });

  test("answers with the id it handed the replica, and never one an untrusted caller chose", async () => {
    const inbound = "0af7651916cd43dd8448eb211c80319c";
    const handed: (string | null)[][] = [];
    const { proxy } = await proxyToReplica((socketPath) =>
      Bun.serve({
        unix: socketPath,
        fetch: (req) => {
          handed.push(["x-request-id", "traceparent", "x-akan-trace-link"].map((name) => req.headers.get(name)));
          return new URL(req.url).pathname === "/silent"
            ? new Response("replica")
            : new Response("replica", { headers: { "x-request-id": req.headers.get("x-request-id") ?? "" } });
        },
      }),
    );
    const from = (address: string) => ({ requestIP: () => ({ address, port: 40_000, family: "IPv4" }) });
    const ask = async (path: string, headers: Record<string, string>, address: string) =>
      (
        await proxy.proxyHttp(
          new Request(`http://localhost${path}`, { headers }),
          from(address) as unknown as Bun.Server<GatewayWsData>,
        )
      ).headers.get("x-request-id");

    const traceparent = `00-${inbound}-b7ad6b7169203331-01`;
    const forged = await ask("/api/orders", { "x-request-id": inbound }, "198.51.100.7");
    const viaIngress = await ask("/api/orders", { traceparent }, "10.0.0.5");
    const viaLoopback = await ask("/api/orders", { traceparent }, "127.0.0.1");
    const silent = await ask("/silent", {}, "198.51.100.7");
    process.env.AKAN_TRACE_ADOPT = "trusted-proxies";
    TrustedProxy.configure("10.0.0.5");
    let relayed: string | null;
    try {
      relayed = await ask("/api/orders", { traceparent }, "10.0.0.5");
    } finally {
      delete process.env.AKAN_TRACE_ADOPT;
      TrustedProxy.reset();
    }

    const minted = [forged, viaIngress, viaLoopback, silent];
    for (const id of minted) {
      expect(id).toMatch(/^[0-9a-f]{32}$/);
      expect(id).not.toBe(inbound);
    }
    expect(new Set(minted).size).toBe(4);
    expect(relayed).toBe(inbound);
    expect(handed.map(([requestId]) => requestId)).toEqual([...minted, relayed]);
    expect(handed.map(([, sent]) => sent?.split("-")[1])).toEqual([...minted, relayed] as string[]);
    expect(handed.map(([, , link]) => link)).toEqual([inbound, inbound, inbound, null, null]);
  });

  test("names the request's id on an answer of its own, and on the log line of the hop that failed", async () => {
    const records: LogRecord[] = [];
    const removeSink = Logger.addSink((entry) => void records.push(entry.record));
    let answer: Response;
    try {
      const { proxy } = await proxyToReplica(
        (socketPath) => Bun.listen({ unix: socketPath, socket: { data: (socket) => void socket.end() } }),
        new Logger("GatewayProxyTest"),
      );
      answer = await proxy.proxyHttp(new Request("http://localhost/api/orders"), server);
    } finally {
      removeSink();
    }

    const id = answer.headers.get("x-request-id");
    expect(answer.status).toBe(502);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(records.filter((record) => record.name === "GatewayProxyTest").map((record) => record.traceId)).toEqual([
      id,
    ]);
  });
});
