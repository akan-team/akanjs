import { describe, expect, test } from "bun:test";
import path from "node:path";

const run = async (...args: string[]) => {
  const script = Bun.spawn([process.execPath, path.join(import.meta.dir, "lateWork.instance.ts"), ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [out, err, code] = await Promise.all([
    new Response(script.stdout).text(),
    new Response(script.stderr).text(),
    script.exited,
  ]);
  return { said: `${out}\n${err}`, code };
};

describe("a script whose transaction is undone while a timer it set has still to save", () => {
  test("goes on, and is told that the save was not stored and where it belongs", async () => {
    const { said, code } = await run();
    expect(said).toContain("Not stored, as the transaction it was started in was undone (the card was refused)");
    expect(said).toMatch(/went on[\s\S]*ended/);
    expect(code).toBe(0);
  });

  test("still fails on any other rejection nobody handles", async () => {
    const { said, code } = await run("--fails");
    expect(said).toContain("error: one of its own");
    expect(code).toBe(1);
  });
});
