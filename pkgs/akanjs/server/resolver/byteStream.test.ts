import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ByteStream, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { FetchClient, type GetFetchTypeFromEndpoint } from "akanjs/fetch";
import { getDefaultInjectRegistry, getDefaultLiveRegistry, serve, ServiceModel } from "akanjs/service";
import { CrossSiteGuard, FetchSerializer, type MiddlewareCls, Timeout } from "akanjs/signal";
import { RestartSchedule } from "../../common/restartSchedule";
import { requestStorage } from "../../fetch/requestStorage";
import { endpoint } from "../../signal/endpoint";
import { None, Public } from "../../signal/guards";
import { HttpPeer } from "../../signal/httpPeer";
import { TestFolders } from "../../test/testFolders";
import type { ChildSupervisor } from "../gateway/childSupervisor";
import { GatewayAnswers } from "../gateway/gatewayAnswers";
import { type ChildState, GatewayChildren } from "../gateway/gatewayChildren";
import { GatewayConfig } from "../gateway/gatewayConfig";
import { GatewayHttpProxy } from "../gateway/gatewayHttpProxy";
import type { GatewayStatus } from "../gateway/gatewayStatus";
import type { GatewayWsData } from "../gateway/gatewayWebSocketRelay";
import { OpenRequests } from "../gateway/openRequests";
import { ServerLimits } from "../routing/serverLimits";
import { SignalResolver } from "./signal.resolver";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false;
type Expect<Type extends true> = Type;

Object.assign(process.env, {
  AKAN_PUBLIC_APP_NAME: "byteStreamTest",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "debug",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
});

const chunkBytes = 256 * 1024;
const wholeChunks = 800;
const root = await mkdtemp(path.join(tmpdir(), "akan-byte-stream-"));
const filePath = path.join(root, "note.bin");
await Bun.write(filePath, "stored bytes");

class Source {
  static last: Source;
  pulled = 0;
  cancelled = false;
  readonly stream: ReadableStream<Uint8Array>;
  constructor({ chunks = wholeChunks, failAt = -1, hangAt = -1 } = {}) {
    Source.last = this;
    this.stream = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          if (this.pulled === hangAt) return await new Promise<void>(() => undefined);
          if (this.pulled === failAt) throw new Error(`disk failed at ${failAt}`);
          if (this.pulled === chunks) return controller.close();
          this.pulled += 1;
          controller.enqueue(randomBytes(chunkBytes));
        },
        cancel: () => {
          this.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
  }
}

class StreamService extends serve("byteStreamTest" as const, () => ({})) {}
class StreamEndpoint extends endpoint(ServiceModel.from(StreamService), ({ query, mutation }) => ({
  raw: query(ByteStream, { guards: [Public] })
    .param("chunks", Int)
    .exec((chunks) => new Source({ chunks }).stream),
  text: query(ByteStream, { guards: [Public] }).exec(() =>
    ByteStream.of(new Source().stream, { contentType: "text/csv", fileName: "rows.csv" }),
  ),
  file: query(ByteStream, { guards: [Public] })
    .search("path", String)
    .exec((path) => Bun.file(path ?? filePath)),
  named: mutation(ByteStream, { guards: [Public] })
    .body("fileName", String)
    .exec((fileName) =>
      ByteStream.of(new Source({ chunks: 2 }).stream, {
        contentType: "application/zip",
        fileName,
        size: 2 * chunkBytes,
      }),
    ),
  response: query(ByteStream, { guards: [Public] }).exec(
    () => new Response(new Source({ chunks: 1 }).stream, { headers: { "content-type": "video/mp4" } }),
  ),
  failsFirst: query(ByteStream, { guards: [Public] }).exec(() => new Source({ failAt: 0 }).stream),
  failsLater: query(ByteStream, { guards: [Public] }).exec(() => new Source({ failAt: 3 }).stream),
  trickles: query(ByteStream, { guards: [Public] }).exec(() => new Source({ hangAt: 1 }).stream),
  slowStart: query(ByteStream, { guards: [Public], timeout: 80 }).exec(() => new Source({ hangAt: 0 }).stream),
  slowHandler: query(ByteStream, { guards: [Public], timeout: 40 }).exec(async () => {
    const { stream } = new Source();
    await Bun.sleep(120);
    return stream;
  }),
  outlivesDeadline: query(ByteStream, { guards: [Public], timeout: 500 }).exec(() =>
    new Source({ chunks: 3 }).stream.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: async (chunk, controller) => {
          controller.enqueue(chunk);
          await Bun.sleep(300);
        },
      }),
    ),
  ),
  closed: query(ByteStream, { guards: [None] }).exec(() => new Source().stream),
})) {}

type StreamFetch = GetFetchTypeFromEndpoint<typeof StreamEndpoint>;
type _RawReturn = Expect<Equal<Awaited<ReturnType<StreamFetch["raw"]>>, Response>>;
type _NamedReturn = Expect<Equal<Awaited<ReturnType<StreamFetch["named"]>>, Response>>;

const servers: { stop: (closeActive?: boolean) => unknown }[] = [];
const ports = { solo: 0, gateway: 0 };
const surfaces = ["solo", "gateway"] as const;

const clientOf = (surface: keyof typeof ports) => {
  const signal = { byteStreamTest: FetchSerializer.serializeServiceSignal(StreamEndpoint) };
  const client = new FetchClient(`http://127.0.0.1:${ports[surface]}/api`, {}, signal);
  return client.handler as unknown as StreamFetch;
};

const errorLines = async (run: () => Promise<void>) => {
  const lines: string[] = [];
  const remove = Logger.addSink(({ record }) => void lines.push(record.message), { minLevel: "error" });
  try {
    await run();
  } finally {
    remove();
  }
  return lines;
};

const until = async (holds: () => boolean) => {
  for (let tries = 0; tries < 1_000 && !holds(); tries += 1) await Bun.sleep(10);
  return holds();
};

beforeAll(async () => {
  const { ApiRouter } = await import("../routing/apiRouter");
  const registry = getDefaultInjectRegistry();
  const { routes } = SignalResolver.resolveEndpoint(StreamEndpoint, new StreamEndpoint() as never, {
    registry,
    env: {} as never,
    live: getDefaultLiveRegistry(),
    middleware: new Map<string, MiddlewareCls>([["timeout", Timeout]]),
  });
  const table = ApiRouter.buildRoutes({
    prefix: "/api",
    websocketPrefix: "/ws",
    routes,
    renderEnvRoutes: {},
    upgradeAppWs: () => false,
  }) as never;
  const socketPath = path.join(root, "replica.sock");
  const solo = Bun.serve({ port: 0, routes: table, development: false });
  const replica = Bun.serve({ unix: socketPath, routes: table, development: false });
  servers.push(solo, replica);

  const logger = new Logger("ByteStreamGateway");
  const config = new GatewayConfig(path.join(root, "server.ts"), { replica: 1, runtimeDir: root, port: 0 });
  const children = new GatewayChildren(logger);
  children.set(0, {
    idx: 0,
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
  const supervisor = { crashLoopDetail: () => null, dialAnswered: () => undefined } as unknown as ChildSupervisor;
  const status = { recordProxyHop: () => undefined } as unknown as GatewayStatus;
  const open = new OpenRequests({ limit: 100, perAddress: null });
  const answers = new GatewayAnswers(logger);
  const limits = new ServerLimits();
  const proxy = new GatewayHttpProxy({ config, children, supervisor, status, limits, open, answers, logger });
  const gateway = Bun.serve<GatewayWsData>({
    port: 0,
    development: false,
    fetch: async (req, server) => await proxy.proxyHttp(req, server),
    websocket: { message: () => undefined },
  });
  servers.push(gateway);
  HttpPeer.hangUp = (req) => {
    for (const server of [solo, replica]) server.timeout(req, 1);
  };
  ports.solo = Number(solo.port);
  ports.gateway = Number(gateway.port);
});

test("a mutation that streams takes no Idempotency-Key, and is sent once whatever the client's retry policy", async () => {
  const keyed = await fetch(`http://127.0.0.1:${ports.solo}/api/named`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "export-1" },
    body: JSON.stringify({ fileName: "a.zip" }),
  });
  expect(keyed.status).toBe(400);
  // @ts-expect-error -- refused in the types too
  await expect(clientOf("solo").named("a.zip", { idempotencyKey: "export-1" })).rejects.toMatchObject({
    code: "streamNotReplayable",
  });

  const keys: (string | null)[] = [];
  const down = Bun.serve({
    port: 0,
    fetch: (req) => {
      keys.push(req.headers.get("idempotency-key"));
      return new Response("restarting", { status: 503 });
    },
  });
  servers.push(down);
  const retry = { attempts: 2, min: 1, max: 1 };
  const origin = `http://127.0.0.1:${down.port}`;
  await expect(clientOf("solo").named("a.zip", { origin, retry })).rejects.toMatchObject({
    error: "base.error.serverUnavailable",
  });
  expect(keys).toEqual([null]);
  await expect(clientOf("solo").file(null, { origin, retry })).rejects.toThrow();
  expect(keys).toEqual([null, null, null]);
});

test("two calls in one page render each get a stream of their own", async () => {
  const [first, second] = await (requestStorage as NonNullable<typeof requestStorage>).run(
    new Request("http://127.0.0.1/ko"),
    async () => {
      const client = clientOf("solo");
      return await Promise.all([client.file(), client.file()]);
    },
  );
  expect(await first.text()).toBe("stored bytes");
  expect(await second.text()).toBe("stored bytes");
});

test("a view behind an MCP host is told it cannot receive a stream", async () => {
  FetchClient.setBridge({ call: async () => null });
  try {
    await expect(clientOf("solo").file()).rejects.toMatchObject({ code: "streamUnavailable" });
  } finally {
    FetchClient.setBridge(null);
  }
});

afterAll(async () => {
  HttpPeer.hangUp = null;
  for (const server of servers.splice(0)) await server.stop(true);
  await TestFolders.remove(root);
});

for (const surface of surfaces)
  describe(`a ByteStream answer, ${surface}`, () => {
    test("reaches the caller as a Response whose headers name the file", async () => {
      const response = await clientOf(surface).named('한글 "a/b"\r\nx-evil: 1.zip');
      expect(ByteStream.infoOf(response)).toEqual({
        contentType: "application/zip",
        fileName: '한글 "a_b"x-evil: 1.zip',
        size: 2 * chunkBytes,
      });
      expect(response.headers.get("x-evil")).toBeNull();
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect((await response.bytes()).byteLength).toBe(2 * chunkBytes);

      const plain = await clientOf(surface).raw(1);
      expect(ByteStream.infoOf(plain)).toEqual({ contentType: "application/octet-stream", fileName: null, size: null });
      expect(plain.headers.get("content-disposition")).toBe("attachment");
      await plain.body?.cancel();
    });

    test("takes a Bun.file and a Response as they are", async () => {
      const file = await clientOf(surface).file();
      expect(ByteStream.infoOf(file).size).toBe(12);
      expect(await file.text()).toBe("stored bytes");
      const response = await clientOf(surface).response();
      expect(ByteStream.infoOf(response)).toEqual({ contentType: "video/mp4", fileName: null, size: null });
      expect(response.headers.get("content-disposition")).toBeNull();
      expect((await response.bytes()).byteLength).toBe(chunkBytes);
    });

    test("lets a native shell's page read the file's name and size", async () => {
      const [origin] = CrossSiteGuard.nativeOrigins;
      const response = await fetch(`http://127.0.0.1:${ports[surface]}/api/file`, { headers: { origin } });
      expect(response.headers.get("access-control-allow-origin")).toBe(origin);
      const exposed = response.headers.get("access-control-expose-headers")?.split(", ");
      expect(exposed).toEqual(expect.arrayContaining(["content-disposition", ByteStream.sizeHeader]));
      await response.body?.cancel();
    });

    test.each(["identity", "br"])(
      "stops the source while the reader is slow, and cancels it (%s)",
      async (encoding) => {
        let received = 0;
        const socket = await Bun.connect({
          hostname: "127.0.0.1",
          port: ports[surface],
          socket: {
            data: (socket, data) => {
              received += data.byteLength;
              socket.pause();
            },
          },
        });
        const path = encoding === "br" ? "text" : `raw/${wholeChunks}`;
        socket.write(`GET /api/${path} HTTP/1.1\r\nHost: x\r\nAccept-Encoding: ${encoding}\r\n\r\n`);
        await until(() => received > 0);
        const source = Source.last;
        for (let held = -1; held !== source.pulled; await Bun.sleep(300)) held = source.pulled;
        expect(source.pulled * chunkBytes).toBeLessThan(24 * 1024 * 1024);
        socket.terminate();
        expect(await until(() => source.cancelled)).toBe(true);
      },
    );

    test("cancels the source when the caller cancels the body or aborts its signal", async () => {
      const cancelled = await clientOf(surface).raw(wholeChunks);
      const first = Source.last;
      await cancelled.body?.cancel();
      expect(await until(() => first.cancelled)).toBe(true);

      const controller = new AbortController();
      const aborted = await clientOf(surface).raw(wholeChunks, { signal: controller.signal });
      const second = Source.last;
      controller.abort();
      await expect(aborted.bytes()).rejects.toThrow();
      expect(await until(() => second.cancelled)).toBe(true);
    });

    test("logs nothing of a caller who left while the source was still working on the next bytes", async () => {
      const lines = await errorLines(async () => {
        const response = await clientOf(surface).trickles();
        const source = Source.last;
        const reader = response.body?.getReader();
        await reader?.read();
        await reader?.cancel();
        expect(await until(() => source.cancelled)).toBe(true);
        await Bun.sleep(50);
      });
      expect(lines).toEqual([]);
    });

    test("answers what fails before the first byte as the endpoint's error", async () => {
      await expect(clientOf(surface).failsFirst()).rejects.toMatchObject({ statusCode: 500 });
      await expect(clientOf(surface).file(path.join(root, "gone.bin"))).rejects.toMatchObject({ statusCode: 500 });
      await expect(clientOf(surface).closed()).rejects.toMatchObject({ statusCode: 403 });
    });

    test("breaks a transfer whose source fails later, instead of ending it short or leaving it open", async () => {
      const lines = await errorLines(async () => {
        const broken = await Promise.all(Array.from({ length: 8 }, async () => await clientOf(surface).failsLater()));
        const endings = await Promise.allSettled(broken.map(async (response) => await response.bytes()));
        expect(endings.map(({ status }) => status)).toEqual(broken.map(() => "rejected"));
      });
      expect(lines.filter((line) => line.includes("stopped streaming"))).toEqual(
        Array.from({ length: 8 }, () => "failsLater stopped streaming: Error: disk failed at 3"),
      );
    }, 20_000);

    test("holds the deadline to the first byte, and cancels what missed it", async () => {
      await expect(clientOf(surface).slowStart({ timeout: 5000 })).rejects.toMatchObject({ statusCode: 504 });
      expect(Source.last.cancelled).toBe(true);
      await expect(clientOf(surface).slowHandler({ timeout: 5000 })).rejects.toMatchObject({ statusCode: 504 });
      expect(await until(() => Source.last.cancelled)).toBe(true);
      const response = await clientOf(surface).outlivesDeadline();
      expect((await response.bytes()).byteLength).toBe(3 * chunkBytes);
    });
  });
