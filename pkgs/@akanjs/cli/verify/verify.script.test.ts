import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { createTempApp } from "@akanjs/devkit/test/testHelpers";
import { VerifyScript } from "./verify.script";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("VerifyScript", () => {
  test("refuses to guess what changed where git cannot be read, instead of answering ok", async () => {
    const { root, workspace } = await createTempApp();
    roots.push(root);

    await expect(new VerifyScript().verify(workspace, [])).rejects.toThrow(
      "git could not be read here, so what changed is unknown: name what to verify, as in `akan verify <app-or-lib>`.",
    );
  });
});
