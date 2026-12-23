import { describe, expect, test } from "bun:test";
import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import { printedInOwnProcess, tempDirs } from "../test/testHelpers";
import { CodegenLock } from "./codegenLock";

const makeRoot = tempDirs("akan-codegen-lock-");
const modulePath = path.join(import.meta.dir, "codegenLock.ts");

/** Another process that took the lock, and holds it until it is killed. */
const holderIn = async (root: string) => {
  const script = `const { CodegenLock } = await import(${JSON.stringify(modulePath)});
await CodegenLock.run(${JSON.stringify(root)}, "holder", async () => {
  process.stdout.write("held\\n");
  await Bun.sleep(60_000);
});`;
  const child = Bun.spawn([process.execPath, "--eval", script], { stdio: ["ignore", "pipe", "inherit"] });
  const reader = child.stdout.getReader();
  await reader.read();
  reader.releaseLock();
  return {
    [Symbol.asyncDispose]: async () => {
      child.kill("SIGKILL");
      await child.exited;
    },
    kill: () => child.kill("SIGKILL"),
  };
};

const waitingAtMost = async (waitTimeoutMs: number, run: () => Promise<void>) => {
  const before = CodegenLock.waitTimeoutMs;
  Object.defineProperty(CodegenLock, "waitTimeoutMs", { value: waitTimeoutMs, configurable: true });
  try {
    await run();
  } finally {
    Object.defineProperty(CodegenLock, "waitTimeoutMs", { value: before, configurable: true });
  }
};

/** Whether the lock is free, asked as another process would: by a wait that gives up at once. */
const isFree = async (root: string) => {
  const script = `const { CodegenLock } = await import(${JSON.stringify(modulePath)});
Object.defineProperty(CodegenLock, "waitTimeoutMs", { value: 0 });
const { Logger } = await import("akanjs/common");
Logger.consoleOutput = false;
let warned = false;
Logger.prototype.warn = () => { warned = true; };
await CodegenLock.run(${JSON.stringify(root)}, "asking", async () => undefined);
console.log(JSON.stringify(!warned));`;
  return await printedInOwnProcess(script, import.meta.dir);
};

describe("CodegenLock", () => {
  test("serializes concurrent callers in the same process", async () => {
    const root = await makeRoot();
    const order: string[] = [];
    const body = async (name: string) => {
      order.push(`${name}:in`);
      await Bun.sleep(20);
      order.push(`${name}:out`);
    };
    await Promise.all([
      CodegenLock.run(root, "a", () => body("a")),
      CodegenLock.run(root, "b", () => body("b")),
      CodegenLock.run(root, "c", () => body("c")),
    ]);
    for (const name of ["a", "b", "c"]) {
      const enter = order.indexOf(`${name}:in`);
      const leave = order.indexOf(`${name}:out`);
      expect(leave).toBe(enter + 1);
    }
  });

  test("is held while the body runs, and free again when it throws", async () => {
    const root = await makeRoot();
    await expect(
      CodegenLock.run(root, "boom", async () => {
        expect(await isFree(root)).toBe(false);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await isFree(root)).toBe(true);
  }, 20_000);

  test("is free the moment a command holding it is killed", async () => {
    const root = await makeRoot();
    await using holder = await holderIn(root);
    expect(await isFree(root)).toBe(false);

    const started = Date.now();
    const next = CodegenLock.run(root, "next", async () => await isFree(root));
    holder.kill();
    expect(await next).toBe(false);
    expect(Date.now() - started).toBeLessThan(CodegenLock.waitTimeoutMs);
  }, 20_000);

  test("waits for another process that holds it, then proceeds without it and leaves it held", async () => {
    const root = await makeRoot();
    await using _holder = await holderIn(root);
    await waitingAtMost(300, async () => {
      const started = Date.now();
      expect(await CodegenLock.run(root, "blocked", async () => "ran")).toBe("ran");
      expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    });
    expect(await isFree(root)).toBe(false);
  }, 20_000);

  //? Root writes through these permissions, and Windows has none of them.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "proceeds at once where its folder cannot be written, which no wait would change",
    async () => {
      const root = await makeRoot();
      const local = path.join(root, "local");
      await mkdir(local);
      await chmod(local, 0o555);
      try {
        const started = Date.now();
        expect(await CodegenLock.run(root, "scan", async () => "ran")).toBe("ran");
        expect(Date.now() - started).toBeLessThan(CodegenLock.waitTimeoutMs / 2);
      } finally {
        await chmod(local, 0o755);
      }
    },
  );
});
