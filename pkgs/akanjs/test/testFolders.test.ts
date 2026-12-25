import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

describe("the folders a test file makes", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "akan-folders-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const probe = (how: string) =>
    //? In this folder no `bunfig.toml` gives the file a temp folder of its own, which would go with all it holds.
    Bun.spawn(["bun", "test", "--isolate", "./testFoldersProbe.fixture.ts"], {
      cwd: import.meta.dir,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_"))),
        PROBE_HOW: how,
        TMPDIR: folder,
        TMP: folder,
        TEMP: folder,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

  test.each([
    ["passes with its drivers open", "open", 0],
    ["fails with its drivers open", "fails", 1],
    ["cannot open a driver again", "restart", 0],
    ["stops its server in a hook of its own", "server", 0],
  ])(
    "are gone when it %s",
    async (_, how, code) => {
      const child = probe(how);
      const [text] = await Promise.all([new Response(child.stderr).text(), child.exited]);
      expect(text).toContain(code ? "1 fail" : "1 pass");
      expect(child.exitCode).toBe(code);
      expect(readdirSync(folder)).toEqual([]);
    },
    30_000,
  );

  test.skipIf(process.platform === "win32").each(["SIGTERM", "SIGINT", "SIGALRM"] as const)(
    "are gone when %s stops it, which still ends it",
    async (signal) => {
      const child = probe("signal");
      const decoder = new TextDecoder();
      let said = "";
      for await (const chunk of child.stdout) {
        said += decoder.decode(chunk);
        if (said.includes("OPEN")) break;
      }
      expect(said).toContain("OPEN 1");
      child.kill(signal);
      await child.exited;
      expect(child.signalCode ?? child.exitCode).toBeOneOf([signal, 128 + os.constants.signals[signal]]);
      expect(readdirSync(folder)).toEqual([]);
    },
    30_000,
  );
});
