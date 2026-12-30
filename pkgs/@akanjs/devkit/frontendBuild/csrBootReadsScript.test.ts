import { describe, expect, test } from "bun:test";
import path from "node:path";
import { CSR_NONCE_PLACEHOLDER } from "akanjs/server/csrChunks";
import type { App } from "../command";
import { tempDirs } from "../test/testHelpers";
import { CsrBootReadsScript } from "./csrBootReadsScript";
import { CsrChunks } from "./csrChunks";

const tempRoot = tempDirs("akan-csr-boot-reads-");
const workspaceApp = { cwdPath: path.resolve(import.meta.dir, "../../../../apps/minimal") } as unknown as App;
//? As `akan build` bundles it: under a production NODE_ENV the native plugins' React hooks, which it does not call, drop out.
const options = {
  define: {
    "process.env.AKAN_PUBLIC_APP_NAME": JSON.stringify("demo"),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  conditions: ["production"],
};
const page = `<!doctype html><html><head>\n<meta charset="utf-8" /><base href="/" /><script type="module" src="./${CsrChunks.dir}/entry0.js"></script></head><body></body></html>`;

describe("CsrBootReadsScript", () => {
  test("bundles the first script alone, with nothing of the page's bundle in it", async () => {
    const script = await CsrBootReadsScript.build(workspaceApp, options);
    const csrDir = await tempRoot();
    await script?.write(csrDir);
    const source = await Bun.file(path.join(csrDir, CsrChunks.dir, script?.name ?? "")).text();

    expect(script?.name).toMatch(/^[a-z0-9]+\.js$/);
    expect(source.length).toBeLessThan(60_000);
    expect(source).toContain("akan:boot-reads:");
    expect(source).not.toMatch(/(?<!document\.)createElement/);
    expect(source).not.toMatch(/\bimport\b/);
  });

  test("tags it after the base and ahead of the page's scripts, where the chunk walk and the nonce stamp find it", async () => {
    const script = await CsrBootReadsScript.build(workspaceApp, options);
    if (!script) throw new Error("the workspace's akanjs has no boot reads entry");
    const csrDir = await tempRoot();
    await script.write(csrDir);
    const html = script.inject(page);

    expect(html.indexOf(script.tag)).toBeGreaterThan(html.indexOf("<base"));
    expect(html.indexOf(script.tag)).toBeLessThan(html.indexOf("entry0.js"));
    expect(script.inject("<html><head></head></html>")).toContain(`<head>\n    ${script.tag}</head>`);
    expect(CsrChunks.stamp(html)).toContain(`<script nonce="${CSR_NONCE_PLACEHOLDER}" type="module" async src=`);
    expect(await CsrChunks.reachedFrom(csrDir, html)).toEqual([`${CsrChunks.dir}/${script.name}`]);
  });

  test("answers null where the app resolves no akanjs", async () => {
    const app = { cwdPath: path.join(await tempRoot(), "apps/demo") } as unknown as App;

    expect(await CsrBootReadsScript.build(app, options)).toBeNull();
  });
});
