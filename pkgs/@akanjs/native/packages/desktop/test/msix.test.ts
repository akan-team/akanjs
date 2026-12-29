import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toastActivator } from "../src/msix.ts";

const dir = mkdtempSync(join(tmpdir(), "akan-native-msix-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const source = (file: string) => JSON.stringify(join(import.meta.dir, "../src", file));

test("a notification's class id is the app's own, and stays in every version of it", () => {
  expect(toastActivator("com.acme.board")).toBe(toastActivator("com.acme.board"));
  expect(toastActivator("com.acme.board")).not.toBe(toastActivator("com.acme.boards"));
  expect(toastActivator("com.acme.board")).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-8[0-9A-F]{3}-A[0-9A-F]{3}-[0-9A-F]{12}$/);
});

test.skipIf(process.platform === "win32")(
  "an app from an .msix starts itself, and its successor waits until this process is gone",
  async () => {
    const marker = join(dir, "marker");
    const successor = join(dir, "successor.ts");
    writeFileSync(
      successor,
      `import { appendFileSync } from "node:fs";
import { afterPredecessor } from ${source("msix.ts")};
await afterPredecessor();
let predecessor = "gone";
try { process.kill(Number(process.env.PREDECESSOR), 0); predecessor = "running"; } catch {}
appendFileSync(${JSON.stringify(marker)}, predecessor + " " + String(process.env.AKAN_NATIVE_START_AFTER) + "\\n");
`,
    );
    const exe = join(dir, "app.sh");
    writeFileSync(exe, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(successor)}\n`);
    chmodSync(exe, 0o755);
    const script = join(dir, "exiting.ts");
    writeFileSync(
      script,
      `import { relaunchAfterExit } from ${source("relaunch.ts")};
process.env.PREDECESSOR = String(process.pid);
const ask = () => relaunchAfterExit(${JSON.stringify(exe)}, [], { msix: true });
await Promise.all([ask(), ask()]);
await Bun.sleep(700);
process.exit(${`(await Bun.file(${JSON.stringify(marker)}).exists()) ? 3 : 0`});
`,
    );
    const exiting = Bun.spawn([process.execPath, script], { stdout: "inherit", stderr: "inherit" });
    expect(await exiting.exited).toBe(0);
    for (let waited = 0; !Bun.file(marker).size && waited < 15_000; waited += 50) await Bun.sleep(50);
    expect(readFileSync(marker, "utf8")).toBe("gone undefined\n");
  },
  30_000,
);
