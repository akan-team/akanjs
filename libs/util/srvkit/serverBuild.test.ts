import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ServerBuild } from "./serverBuild";

describe("ServerBuild", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "server-build-"));
    await Bun.write(path.join(dir, ".akan/artifact/client/chunks/0hyb.js"), `${"a;".repeat(500)}e.brief.trim();`);
    await Bun.write(path.join(dir, "akan.env.js"), "a secret");
  });
  afterAll(async () => await rm(dir, { recursive: true, force: true }));

  test("the code around a frame of this build is read, and no more than a glance of it", async () => {
    const code = await ServerBuild.codeAt("Row 0hyb.js:1:1008", dir);
    expect(code).toContain("e.brief.trim();");
    expect(code.length).toBeLessThanOrEqual(180);
  });

  test("a frame names a file of the pages' bundle alone, whatever a sender writes", async () => {
    for (const frame of [
      "../../../akan.env.js:1:1",
      "akan.env.js:1:1",
      "gone.js:1:1",
      "/etc/passwd:1:1",
      "",
      undefined,
    ])
      expect(await ServerBuild.codeAt(frame, dir)).toBe("");
  });
});
