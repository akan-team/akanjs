import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GrowthNotes } from "../growth/GrowthNotes";
import { BundleSizeGate } from "./BundleSizeGate";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const code = (size: number, ...imports: string[]) => {
  const head = imports.join("\n");
  return `${head}\n//${"x".repeat(size - head.length - 3)}`;
};

const built = async (files: Record<string, string>) => {
  const root = await mkdtemp(path.join(tmpdir(), "bundle-size-"));
  roots.push(root);
  const dist = path.join(root, "dist/apps/minimal");
  for (const entry of ["main.js", "main.bundle.js", "ops.bundle.js", "rscWorker.js", "console-runtime.js"])
    await Bun.write(path.join(dist, entry), code(10));
  for (const [name, text] of Object.entries(files)) await Bun.write(path.join(dist, name), text);
  await Bun.write(
    path.join(root, "local/build-meta/minimal/server.json"),
    JSON.stringify({
      outputs: Object.fromEntries(
        Object.keys(files).map((name) => [`./${name}`, { inputs: { [`${name}.ts`]: { bytesInOutput: 5 } } }]),
      ),
    }),
  );
  return new BundleSizeGate(root);
};

describe("bundle size gate", () => {
  const files = {
    "server.js": code(1_000, `import{a}from"./chunk-a.js";`, `const c=()=>import("./chunk-c.js");`),
    "chunk-a.js": code(20_000, `import"./chunk-b.js";export const a=1;`),
    "chunk-b.js": code(300_000, `import"./chunk-a.js";import"react";`),
    "chunk-c.js": code(50_000),
  };

  test("counts an entry with the chunks it loads at its start, and not with one it may load later", async () => {
    const gate = await built(files);
    const measured = await gate.measure();
    expect(measured).toMatchObject({ "server.js": 321_000, "main.bundle.js": 10, "chunk-*.js": 370_000 });
    const base = { measured: { ...measured, "server.js": 310_000 }, notes: new GrowthNotes() };
    const rows = gate.check(measured, { base });
    expect(rows.find(({ metric }) => metric === "server.js")).toMatchObject({
      limit: 314_096,
      note: "1.0KB in the file, the rest in 2 chunks it loads at its start",
    });
    expect(rows.find(({ metric }) => metric === "main.bundle.js")).not.toHaveProperty("note");
    expect((await gate.contributors("server.js")).map(({ input }) => input)).toEqual([
      "server.js.ts",
      "chunk-a.js.ts",
      "chunk-b.js.ts",
    ]);
    expect(await gate.contributors("csr/")).toEqual([]);
  });

  test("lets an entry grow by 8KB at most, however much it loads, and by what a commit gives a reason for", async () => {
    const gate = await built(files);
    const limitUnder = async (messages: string) => {
      const base = { measured: { "server.js": 2_000_000 }, notes: GrowthNotes.parse(messages) };
      return gate.check(await gate.measure(), { base }).find(({ metric }) => metric === "server.js")?.limit;
    };
    expect(await limitUnder("")).toBe(2_008_192);
    expect(await limitUnder("feat: gRPC\n\nGrows: server.js by 20 KB: the client is in the server now")).toBe(
      2_028_672,
    );
  });

  test("names the file a build did not write", async () => {
    const gate = await built({ "chunk-a.js": code(10) });
    await expect(gate.measure()).rejects.toThrow("server.js");
  });
});
