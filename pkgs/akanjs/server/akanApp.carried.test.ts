import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TestFolders } from "../test/testFolders";
import { AkanApp } from "./akanApp";
import { ProcessExit } from "./lifecycle/processExit";

let dir = "";

afterEach(() => {
  delete process.env.BUN_BE_BUN;
  if (dir) TestFolders.removeNow(dir);
  dir = "";
});

test("a desktop app's server that asks for replicas is refused before it starts a gateway", async () => {
  dir = mkdtempSync(join(tmpdir(), "akan-carried-"));
  process.env.BUN_BE_BUN = "1";
  const app = new AkanApp(join(dir, "server.ts"), { replica: 2, runtimeDir: dir });
  const exited = spyOn(ProcessExit, "with").mockImplementation(() => undefined);
  const said = spyOn(app.logger, "error").mockImplementation(() => undefined);
  await app.start();
  expect(exited.mock.calls).toEqual([[1]]);
  expect(said.mock.calls).toEqual([[expect.stringMatching(/^A desktop app's server runs in one process/)]]);
  exited.mockRestore();
});
