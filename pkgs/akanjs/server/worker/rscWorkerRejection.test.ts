import { describe, expect, test } from "bun:test";
import path from "node:path";
import { type LogRecord, logSeverity } from "akanjs/common";
import { ErrorReporting } from "../../signal/errorReporting";
import { until } from "../../test/until";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";

interface Harness {
  rsc: RscWorker;
  body: (route: string) => Promise<string>;
  errors: () => string[];
}

const withRejectionWorker = async (env: Record<string, string>, run: (harness: Harness) => Promise<void>) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_PUBLIC_APP_NAME: "rejection",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    ...env,
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscWorkerRejection.fixture.tsx"),
    pagesBundleBuildId: 1,
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
  } as unknown as BaseBuildArtifact);
  const logged: LogRecord[] = [];
  rsc.onLogRecords = (records) => logged.push(...records);
  try {
    await rsc.ready;
    rsc.setLogLevel(logSeverity.error);
    await run({
      rsc,
      body: async (route) => {
        const result = await rsc.renderWithMeta(new Request(`http://localhost/en/${route}`));
        return result.type === "stream" ? await new Response(result.stream).text() : result.type;
      },
      errors: () => logged.filter(({ level }) => level === "error").map(({ message }) => message),
    });
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

describe("RscWorker and a promise a page left unhandled", () => {
  test("keeps the worker and every other page it is rendering, and logs and reports the rejection once", async () => {
    const reported: string[] = [];
    ErrorReporting.use((error, { source }) => void reported.push(`${source}: ${error.message}`));
    try {
      await withRejectionWorker({}, async ({ rsc, body, errors }) => {
        const steady = body("steady");
        await body("loose").catch(() => undefined);
        expect(await steady).toContain("steady content");
        expect(rsc.getMetrics().rscWorkerRestartCount).toBe(0);
        const lines = errors().filter((line) => line.includes("second read failed"));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toStartWith("[rsc] unhandled rejection");
        expect(reported.filter((line) => line.includes("second read failed"))).toEqual(["render: second read failed"]);
      });
    } finally {
      ErrorReporting.use(null);
    }
  }, 20_000);

  test("takes a redirect nobody waited for as no failure", async () => {
    await withRejectionWorker({}, async ({ rsc, body, errors }) => {
      const steady = body("steady");
      await body("looseMove").catch(() => undefined);
      expect(await steady).toContain("steady content");
      expect(rsc.getMetrics().rscWorkerRestartCount).toBe(0);
      expect(errors().filter((line) => line.includes("unhandled"))).toEqual([]);
    });
  }, 20_000);

  test("ends the worker on it when AKAN_FATAL_UNHANDLED_REJECTION asks for that", async () => {
    await withRejectionWorker({ AKAN_FATAL_UNHANDLED_REJECTION: "1" }, async ({ rsc, body, errors }) => {
      await body("loose").catch(() => undefined);
      const lines = () => errors().filter((line) => line.includes("second read failed"));
      await until(() => rsc.getMetrics().rscWorkerRestartCount === 1 && lines().length > 0);
      expect(lines()).toHaveLength(1);
    });
  }, 20_000);
});
