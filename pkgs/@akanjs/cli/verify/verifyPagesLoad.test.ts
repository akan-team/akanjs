import { afterEach, describe, expect, test } from "bun:test";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";
import { createTempApp, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { VerifyPagesLoad } from "./verifyPagesLoad";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const loadOf = async (bundle: string, timeoutMs?: number) => {
  const { root, app } = await createTempApp();
  roots.push(root);
  await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"), "junction");
  await writeText(path.join(app.cwdPath, "page/count.tsx"), "export {};\n");
  const artifactDir = path.join(app.cwdPath, "out");
  await writeText(path.join(artifactDir, "server/pages.js"), bundle);
  await writeJson(path.join(artifactDir, "base-artifact.json"), { pagesBundlePath: "server/pages.js" });
  return (await VerifyPagesLoad.check(app, artifactDir, { timeoutMs })).map(({ file, severity, message }) => [
    file,
    severity,
    message,
  ]);
};

describe("VerifyPagesLoad", () => {
  test("says nothing of pages that load, or of a build that wrote none", async () => {
    expect(
      await loadOf(
        'import { cache } from "react";\nexport const pages = { "./count.tsx": async () => cache(() => 1) };\n',
      ),
    ).toEqual([]);
    const { root, app } = await createTempApp();
    roots.push(root);
    expect(await VerifyPagesLoad.check(app, path.join(root, "none"))).toEqual([]);
  });

  test("fails on a bundle that does not link under the react-server condition", async () => {
    const [[file, severity, message] = []] = await loadOf(
      'import { useState } from "react";\nexport const pages = { "./count.tsx": async () => useState };\n',
    );

    expect([file, severity]).toEqual([null, "error"]);
    expect(message).toStartWith(
      "No page of demo would load on the server: Export named 'useState' not found in module",
    );
  });

  test("warns about the one page whose module throws, by its file", async () => {
    expect(
      await loadOf(
        'import * as React from "react";\nexport const pages = { "./ok.tsx": async () => 1, "./count.tsx": async () => React.createContext(null) };\n',
      ),
    ).toEqual([
      [
        "apps/demo/page/count.tsx",
        "warning",
        expect.stringMatching(/^This page fails as the server loads it: .*createContext is not a function/),
      ],
    ]);
  });

  test("reports a bundle that ends the process or never finishes as it loads", async () => {
    expect(await loadOf("process.exit(0);\nexport const pages = {};\n")).toEqual([
      [
        null,
        "error",
        "No page of demo would load on the server: loading the server pages ended the process before it could be read",
      ],
    ]);
    expect(
      await loadOf("await new Promise((resolve) => setTimeout(resolve, 60_000));\nexport const pages = {};\n", 1500),
    ).toEqual([
      [null, "error", "No page of demo would load on the server: loading the server pages took over 1.5 seconds"],
    ]);
  });
});
