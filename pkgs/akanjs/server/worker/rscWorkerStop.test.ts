import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import type { BaseBuildArtifact } from "../buildArtifact";
import { OtlpExporter } from "../otlp/otlpExporter";
import { RscWorker } from "../web/rscWorkerHost";

//? Told its folder by the bundle it is given, not by an env the tests running beside it would share.
const stubSource = `import fs from "node:fs";
import net from "node:net";
import path from "node:path";
process.on("SIGTERM", () => undefined);
process.on("message", (message) => {
  if (message.type === "init") {
    const dir = path.dirname(message.pagesBundlePath);
    const spawnsFile = path.join(dir, "spawns");
    const spawn = (fs.existsSync(spawnsFile) ? Number(fs.readFileSync(spawnsFile, "utf8")) : 0) + 1;
    fs.writeFileSync(spawnsFile, String(spawn));
    const line = net.connect(Number(fs.readFileSync(path.join(dir, "port"), "utf8")), "127.0.0.1");
    line.on("error", () => undefined);
    line.on("close", () => process.exit());
    line.write(String(spawn));
    line.once("data", () => {
      const crashes = path.basename(message.pagesBundlePath) === "crashes.js";
      if (crashes && spawn === 2) {
        process.send?.({ type: "error", requestId: "__init__", message: "pages bundle failed to import" });
        return;
      }
      process.send?.({ type: "ready" });
      if (crashes && spawn === 1) setTimeout(() => process.exit(1), 20);
    });
    return;
  }
  if (message.type === "render") process.send?.({ type: "not-found", requestId: message.requestId });
});
process.send?.({ type: "hello" });
`;

const eventually = async (done: () => boolean, ms = 8_000) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await Bun.sleep(20);
  return done();
};

const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-stub-"));
const workerPath = process.env.AKAN_RSC_WORKER_PATH;
beforeAll(() => {
  process.env.AKAN_RSC_WORKER_PATH = path.join(stubDir, "worker.ts");
  fs.writeFileSync(process.env.AKAN_RSC_WORKER_PATH, stubSource);
});
afterAll(() => {
  if (workerPath === undefined) delete process.env.AKAN_RSC_WORKER_PATH;
  else process.env.AKAN_RSC_WORKER_PATH = workerPath;
  TestFolders.removeNow(stubDir);
});

interface Stubs {
  hasStarted: (spawn: number) => boolean;
  isRunning: (spawn: number) => boolean;
}

//? A worker is known by the connection it holds until it ends: Windows gives its pid to the next process at once.
//? It is answered before it says how its init went, since the host kills one that failed as soon as it hears of it.
const withStub = async (
  run: (rsc: RscWorker, stubs: Stubs) => Promise<void>,
  bundle: "pages.js" | "crashes.js" = "pages.js",
) => {
  const { dir, removeNow } = TestFolders.make("akan-rsc-stop");
  const started = new Set<number>();
  const running = new Set<number>();
  const listener = Bun.listen<{ spawn: number }>({
    hostname: "127.0.0.1",
    port: 0,
    data: { spawn: 0 },
    socket: {
      data: (socket, sent) => {
        const spawn = Number(sent);
        socket.data = { spawn };
        started.add(spawn);
        running.add(spawn);
        socket.write("known");
      },
      close: (socket) => void running.delete(socket.data.spawn),
    },
  });
  fs.writeFileSync(path.join(dir, "port"), String(listener.port));
  const rsc = new RscWorker({
    pagesBundlePath: path.join(dir, bundle),
    pagesBundleBuildId: 1,
  } as BaseBuildArtifact);
  try {
    await rsc.ready;
    await run(rsc, { hasStarted: (spawn) => started.has(spawn), isRunning: (spawn) => running.has(spawn) });
  } finally {
    rsc.kill();
    listener.stop(true);
    removeNow();
  }
};

describe("a worker that never runs its SIGTERM handler", () => {
  test("is SIGKILLed once its flush window has passed when the host is disposed", async () => {
    //? Windows has no SIGTERM: the host asks an exporting worker to stop over ipc there, and kills any other at once.
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:9";
    try {
      await withStub(async (rsc, { isRunning }) => {
        const stoppedAt = performance.now();
        rsc.kill();
        expect(await eventually(() => !isRunning(1))).toBe(true);
        expect(performance.now() - stoppedAt).toBeGreaterThanOrEqual(OtlpExporter.shutdownBudgetMs);
      });
    } finally {
      if (endpoint === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = endpoint;
    }
  }, 20_000);

  test.concurrent("is SIGKILLed after a rolling recycle has replaced it", async () => {
    await withStub(async (rsc, { hasStarted, isRunning }) => {
      expect(rsc.restartWhenIdle("test")).toBe(true);
      expect(await eventually(() => rsc.getMetrics().rscWorkerStatus === "ready")).toBe(true);
      expect(await eventually(() => hasStarted(2))).toBe(true);

      expect(await eventually(() => !isRunning(1))).toBe(true);
      expect(isRunning(2)).toBe(true);
    });
  }, 20_000);

  test.concurrent("is SIGKILLed when a crash's replacement fails its init, so the next replacement boots", async () => {
    await withStub(async (rsc, { hasStarted, isRunning }) => {
      expect(await eventually(() => hasStarted(2))).toBe(true);
      expect(await eventually(() => !isRunning(2))).toBe(true);
      expect(await eventually(() => rsc.getMetrics().rscWorkerStatus === "ready")).toBe(true);
      expect((await rsc.renderWithMeta(new Request("http://localhost/en"))).type).toBe("not-found");
    }, "crashes.js");
  }, 20_000);
});

describe("an exporting worker whose host goes away", () => {
  test.concurrent("exits 0 once its last flush has had its bounded window, with a collector that never answers", async () => {
    const posts: string[] = [];
    const collector = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        posts.push(await req.text());
        return await new Promise<Response>(() => undefined);
      },
    });
    const hello = Promise.withResolvers<void>();
    const worker = Bun.spawn(["bun", "--conditions", "react-server", path.join(import.meta.dir, "rscWorker.tsx")], {
      ipc: (message: { type?: string }) => {
        if (message.type === "hello") hello.resolve();
      },
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "advanced",
      env: {
        ...process.env,
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${collector.port}/v1/logs`,
        OTEL_BLRP_SCHEDULE_DELAY: "60000",
      },
    });
    try {
      await hello.promise;
      const disconnectedAt = performance.now();
      worker.disconnect();
      const code = await Promise.race([worker.exited, Bun.sleep(8_000).then(() => "still running")]);
      const tookMs = performance.now() - disconnectedAt;

      expect(code).toBe(0);
      expect(tookMs).toBeGreaterThan(OtlpExporter.shutdownBudgetMs - 200);
      expect(tookMs).toBeLessThan(OtlpExporter.shutdownBudgetMs + 1_500);
      expect(posts.join("\n")).toContain("parent IPC channel closed");
    } finally {
      worker.kill("SIGKILL");
      collector.stop(true);
    }
  }, 20_000);
});
