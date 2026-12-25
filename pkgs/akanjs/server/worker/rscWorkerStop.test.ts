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
import path from "node:path";
process.on("SIGTERM", () => undefined);
process.on("message", (message) => {
  if (message.type === "init") {
    const spawnsFile = path.join(path.dirname(message.pagesBundlePath), "spawns");
    const spawn = (fs.existsSync(spawnsFile) ? Number(fs.readFileSync(spawnsFile, "utf8")) : 0) + 1;
    fs.writeFileSync(spawnsFile, String(spawn));
    fs.writeFileSync(spawnsFile + "." + spawn, String(process.pid));
    const crashes = path.basename(message.pagesBundlePath) === "crashes.js";
    if (crashes && spawn === 2) {
      process.send?.({ type: "error", requestId: "__init__", message: "pages bundle failed to import" });
      return;
    }
    process.send?.({ type: "ready" });
    if (crashes && spawn === 1) setTimeout(() => process.exit(1), 20);
    return;
  }
  if (message.type === "render") process.send?.({ type: "not-found", requestId: message.requestId });
});
process.send?.({ type: "hello" });
`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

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

const withStub = async (
  run: (rsc: RscWorker, pidOf: (spawn: number) => number, spawned: (spawn: number) => boolean) => Promise<void>,
  bundle: "pages.js" | "crashes.js" = "pages.js",
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-stop-"));
  const pidFile = (spawn: number) => path.join(dir, `spawns.${spawn}`);
  const spawned = (spawn: number) => fs.existsSync(pidFile(spawn));
  const pidOf = (spawn: number) => Number(fs.readFileSync(pidFile(spawn), "utf8"));
  const rsc = new RscWorker({
    pagesBundlePath: path.join(dir, bundle),
    pagesBundleBuildId: 1,
  } as BaseBuildArtifact);
  try {
    await rsc.ready;
    await run(rsc, pidOf, spawned);
  } finally {
    rsc.kill();
    for (const name of fs.readdirSync(dir).filter((file) => /^spawns\.\d+$/.test(file)))
      try {
        process.kill(Number(fs.readFileSync(path.join(dir, name), "utf8")), "SIGKILL");
      } catch {}
    TestFolders.removeNow(dir);
  }
};

describe("a worker that never runs its SIGTERM handler", () => {
  test("is SIGKILLed once its flush window has passed when the host is disposed", async () => {
    //? Windows has no SIGTERM: the host asks an exporting worker to stop over ipc there, and kills any other at once.
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:9";
    try {
      await withStub(async (rsc, pidOf) => {
        const pid = pidOf(1);
        const stoppedAt = performance.now();
        rsc.kill();
        await Bun.sleep(500);

        expect(alive(pid)).toBe(true);
        expect(await eventually(() => !alive(pid))).toBe(true);
        expect(performance.now() - stoppedAt).toBeGreaterThanOrEqual(OtlpExporter.shutdownBudgetMs);
      });
    } finally {
      if (endpoint === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = endpoint;
    }
  }, 20_000);

  test.concurrent("is SIGKILLed after a rolling recycle has replaced it", async () => {
    await withStub(async (rsc, pidOf) => {
      const old = pidOf(1);
      expect(rsc.restartWhenIdle("test")).toBe(true);
      expect(await eventually(() => rsc.getMetrics().rscWorkerStatus === "ready")).toBe(true);
      expect(pidOf(2)).not.toBe(old);

      expect(await eventually(() => !alive(old))).toBe(true);
      expect(alive(pidOf(2))).toBe(true);
    });
  }, 20_000);

  test.concurrent("is SIGKILLed when a crash's replacement fails its init, so the next replacement boots", async () => {
    await withStub(async (rsc, pidOf, spawned) => {
      expect(await eventually(() => spawned(2))).toBe(true);
      const failed = pidOf(2);

      expect(await eventually(() => !alive(failed))).toBe(true);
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
