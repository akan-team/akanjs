import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";

test("a worker that cannot load its pages gets the stack to the log before it is ended", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-boot-log-"));
  const broken = path.join(dir, "broken");
  const pagesBundlePath = path.join(dir, "pages.js");
  fs.writeFileSync(
    pagesBundlePath,
    `import fs from "node:fs";
const readSettings = () => { if (fs.existsSync(${JSON.stringify(broken)})) throw new Error("settings are gone"); };
readSettings();
export const pages = {};
`,
  );
  const vars = {
    AKAN_LOG_STREAM: "1",
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const lines: string[] = [];
  const rsc = new RscWorker({ pagesBundlePath, pagesBundleBuildId: 1 } as unknown as BaseBuildArtifact);
  rsc.onLogRecords = (records) => lines.push(...records.map(({ message }) => message));
  try {
    await rsc.ready;
    fs.writeFileSync(broken, "1");
    process.kill(Number(rsc.getMetrics().rscWorkerPid), "SIGKILL");
    const deadline = Date.now() + 10_000;
    while (rsc.getMetrics().rscWorkerRestartCount !== 2 && Date.now() < deadline) await Bun.sleep(5);
    expect(rsc.getMetrics().rscWorkerRestartCount).toBe(2);
    expect(lines.join("\n")).toMatch(/init failed: [^]*settings are gone[^]*readSettings/);
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    TestFolders.removeNow(dir);
  }
}, 20_000);
