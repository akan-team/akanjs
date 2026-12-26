import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { UndeclaredNamesGate } from "./UndeclaredNamesGate";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const built = async (files: Record<string, string>) => {
  const root = await mkdtemp(path.join(tmpdir(), "undeclared-names-test-"));
  roots.push(root);
  for (const [name, code] of Object.entries(files)) await Bun.write(path.join(root, "dist/apps", name), code);
  return new UndeclaredNamesGate(root);
};

describe("undeclared names gate", () => {
  test("names each undeclared name once, by file and line, in every app and kind of page", async () => {
    const gate = await built({
      "one/.akan/artifact/client/chunks/a.js":
        'const late=()=>import("./b.js");\nexport const open=async()=>[await__late("./b.js"),await__late("./c.js")];',
      "one/csr/_akan/csr/b.js": "export const b=()=>helper();",
      "one/server.js": "Bun.serve(serverOnly);",
      "two/csr/_akan/csr/c.js":
        'import{x}from"./d.js";export const c=()=>[x,document.title,typeof absent,process.env.AKAN_PUBLIC_A];',
    });
    const measured = await gate.measure();

    expect(measured).toEqual({ one: 2, two: 0 });
    const [one, two] = gate.check(measured);
    expect(one).toMatchObject({ metric: "one", value: 2, limit: 0 });
    expect(one?.note).toContain("a.js:2 'await__late' is not defined. 2 in all: ");
    expect(one?.note).toContain("b.js:1 'helper' is not defined. 1 in all: ");
    expect(two?.note).toBeUndefined();
  });

  test("asks for a build where there is none", async () => {
    const gate = await built({ "one/main.js": "" });

    await expect(gate.measure()).rejects.toThrow("has no built app");
  });
});
