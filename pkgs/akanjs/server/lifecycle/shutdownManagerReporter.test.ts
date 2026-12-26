import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorReporting } from "../../signal/errorReporting";
import { TestFolders } from "../../test/testFolders";

type ReporterKind = "detached" | "throws" | "rejects" | "ownEndpoint";

const dirs: string[] = [];
const children: Bun.Subprocess[] = [];
afterEach(async () => {
  for (const child of children) child.kill("SIGKILL");
  //? Windows keeps a process's folder from being removed until the process has ended.
  await Promise.all(children.splice(0).map((child) => child.exited));
  for (const dir of dirs.splice(0)) TestFolders.removeNow(dir);
});

const source = (file: string) => JSON.stringify(join(import.meta.dir, file));

//? A real process: the runner's own `unhandledRejection` handler would fail the suite on the rejections this needs.
const reporterCallsOf = async (kind: ReporterKind): Promise<number> => {
  const dir = mkdtempSync(join(tmpdir(), "akan-reporter-loop-"));
  dirs.push(dir);
  const script = join(dir, "server.ts");
  writeFileSync(
    script,
    [
      `import { ErrorReporting } from ${source("../../signal/errorReporting.ts")};`,
      `import { logCrash } from ${source("../../signal/trace.ts")};`,
      `import { ShutdownManager } from ${source("shutdownManager.ts")};`,
      "let calls = 0;",
      "ShutdownManager.register({ debug: () => {}, error: () => {} } as never, async () => {});",
      "const endpoint = Bun.serve({",
      "  port: 0,",
      "  fetch: () => {",
      `    logCrash(null, { name: "App", type: "query", key: "orderTotal", error: new Error("no stock"), status: 503 });`,
      `    return new Response(null, { status: 503 });`,
      "  },",
      "});",
      "const reporters = {",
      `  detached: () => void Promise.reject(new Error("the tracker is down")),`,
      "  throws: () => {",
      `    throw new Error("the tracker is down");`,
      "  },",
      `  rejects: async () => await Promise.reject(new Error("the tracker is down")),`,
      "  ownEndpoint: () => void fetch(endpoint.url),",
      "};",
      "ErrorReporting.use((error, context) => {",
      "  calls += 1;",
      `  return reporters[${JSON.stringify(kind)}](error, context);`,
      "});",
      `void Promise.reject(new Error("the app's own failure"));`,
      "let settled = -1;",
      "for (let waited = 0; waited < 4_000 && (waited < 600 || settled !== calls); waited += 200) {",
      "  settled = calls;",
      "  await Bun.sleep(200);",
      "}",
      "endpoint.stop(true);",
      //? Windows drops an ipc message sent right before the exit, so the exit runs from the send's callback.
      "process.send?.({ calls }, undefined, undefined, () => process.exit(0));",
    ].join("\n"),
  );
  const reported = Promise.withResolvers<number>();
  const child = Bun.spawn([process.execPath, script], {
    cwd: dir,
    env: { ...process.env, NODE_ENV: "test", AKAN_FATAL_UNHANDLED_REJECTION: "" },
    ipc: (message) => reported.resolve((message as { calls: number }).calls),
    onDisconnect: () => reported.resolve(Number.NaN),
    stdout: "ignore",
    stderr: "ignore",
  });
  children.push(child);
  return await Promise.race([reported.promise, Bun.sleep(15_000).then(() => Number.NaN)]);
};

test("a reporter whose own send keeps failing is called a bounded number of times, however it fails", async () => {
  const [detached, throws, rejects, ownEndpoint] = await Promise.all(
    (["detached", "throws", "rejects", "ownEndpoint"] as const).map((kind) => reporterCallsOf(kind)),
  );

  expect(detached).toBeGreaterThanOrEqual(1);
  expect(detached).toBeLessThanOrEqual(ErrorReporting.processPerMinute);
  expect([throws, rejects]).toEqual([1, 1]);
  expect(ownEndpoint).toBeGreaterThanOrEqual(1);
  expect(ownEndpoint).toBeLessThanOrEqual(ErrorReporting.perMinute);
}, 30_000);
