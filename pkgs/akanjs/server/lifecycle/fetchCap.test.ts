import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUILD_ENV_FILE } from "./buildEnv";
import { FetchCap } from "./fetchCap";

const tempRoots: string[] = [];

afterAll(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
});

describe("FetchCap", () => {
  test("reads what Bun reads: its own 256 for a number it does not take", () => {
    const held = (value?: string) => FetchCap.held({ [FetchCap.key]: value });
    expect([held("300"), held(" 65535 ")]).toEqual([300, 65_535]);
    expect([held(), held(""), held("0"), held("many"), held("65536")]).toEqual([256, 256, 256, 256, 256]);
  });

  test("hands a child the operator's number, else the most", () => {
    expect(FetchCap.handed({ [FetchCap.key]: "512" })).toEqual({ [FetchCap.key]: "512" });
    expect(FetchCap.handed({})).toEqual({ [FetchCap.key]: "65535" });
  });

  //? Windows replaces no process in place: there the gateway keeps under Bun's 256 and says so.
  test.skipIf(process.platform === "win32")(
    "a build started by hand begins again as the same process, and then sends more than 256 fetches at once",
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "akan-fetch-cap-"));
      tempRoots.push(dir);
      writeFileSync(path.join(dir, BUILD_ENV_FILE), JSON.stringify({ [FetchCap.key]: "65535", GREETING: "hi" }));
      const entry = path.join(dir, "main.ts");
      writeFileSync(
        entry,
        `console.info("begins as " + process.pid);
await import(${JSON.stringify(path.join(import.meta.dir, "loadBuildEnv.ts"))});
let open = 0;
let most = 0;
const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async () => {
  most = Math.max(most, ++open);
  await Bun.sleep(400);
  open -= 1;
  return new Response("ok");
} });
await Promise.all(Array.from({ length: 300 }, () => fetch(server.url).then((res) => res.text())));
console.info(JSON.stringify({ pid: process.pid, args: process.argv.slice(2), greeting: process.env.GREETING, most }));
process.exit(0);
`,
      );
      const run = async (env: Record<string, string> = {}, ipc?: () => void) => {
        const proc = Bun.spawn([process.execPath, "--no-env-file", entry, "ops", "two words"], {
          env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
          stdout: "pipe",
          stderr: "pipe",
          ...(ipc ? { ipc } : {}),
        });
        const [stdout, stderr] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        expect(stderr).toBe("");
        const lines = stdout.trim().split("\n");
        return { begun: lines.length - 1, ...JSON.parse(lines.at(-1) ?? "null"), pid: proc.pid };
      };
      const args = ["ops", "two words"];

      expect(await run()).toMatchObject({ begun: 2, args, greeting: "hi", most: 300 });
      expect(await run({ [FetchCap.key]: "256" })).toMatchObject({ begun: 1, args, greeting: "hi", most: 256 });
      expect(await run({}, () => undefined)).toMatchObject({ begun: 1, args, greeting: "hi", most: 256 });
    },
    30_000,
  );
});
