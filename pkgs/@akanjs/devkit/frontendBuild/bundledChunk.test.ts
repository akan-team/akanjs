import { describe, expect, test } from "bun:test";
import { cpuMsOf } from "../test/testHelpers";
import { BundledChunk } from "./bundledChunk";

describe("BundledChunk", () => {
  const read = (source: string) =>
    BundledChunk.read(source, (specifier) => (specifier.startsWith(".") ? specifier : null));

  test("takes a minified chunk apart", () => {
    const chunk = read(
      'import{a as b,c}from"./x.js";import"./y.js";import{useState as s}from"react";var d=b(c,s);export{d as default,d as D};',
    );

    expect(chunk.imports).toEqual([
      {
        chunk: "./x.js",
        bindings: [
          { imported: "a", local: "b" },
          { imported: "c", local: "c" },
        ],
      },
      { chunk: "./y.js", bindings: [] },
    ]);
    expect(chunk.code).toBe('import{useState as s}from"react";var d=b(c,s);');
    expect(chunk.exports).toEqual([
      { imported: "default", local: "d" },
      { imported: "D", local: "d" },
    ]);
  });

  test("names the files of another bundle it loads with it, however they are imported, and none it opens later", () => {
    const chunk = read(
      'import{a}from"./x.js";import{store as A}from"pkg/store";import B,{c}from"react";import*as D from"pkg/view";import"pkg/effect";import{e}from"react";A(B,c,D,e,()=>import("pkg/later"),x.import("no"));',
    );

    expect(chunk.outside).toEqual(["pkg/effect", "pkg/store", "pkg/view", "react"]);
  });

  test("names no package only a text of the chunk imports", () => {
    const chunk = read(
      'import{a}from"react";var b=`import { z } from "zod"`,c=\'import"pkg/effect"\';a(b,c);export{b as code};',
    );

    expect(chunk.outside).toEqual(["react"]);
  });

  test("names the chunk a Windows path loads with its backslashes as they are", () => {
    const chunk = BundledChunk.read(String.raw`import{a}from"akan-chunk:C:\\z\\chunks\\x.js";a();`, (specifier) =>
      specifier.startsWith("akan-chunk:") ? specifier.slice("akan-chunk:".length) : null,
    );

    expect(chunk.imports).toEqual([{ chunk: String.raw`C:\z\chunks\x.js`, bindings: [{ imported: "a", local: "a" }] }]);
    expect(chunk.code).toBe("a();");
  });

  test("takes an unminified chunk apart", () => {
    const chunk = read('import {\n  a as b\n} from "./x.js";\nvar d = b;\nexport {\n  d\n};\n');

    expect(chunk.imports).toEqual([{ chunk: "./x.js", bindings: [{ imported: "a", local: "b" }] }]);
    expect(chunk.code).toBe("var d = b;");
    expect(chunk.exports).toEqual([{ imported: "d", local: "d" }]);
  });

  test("removes Bun's table of lazy chunks", () => {
    const chunk = read(
      'import{p as $l}from"./r.js";$l(import.meta.url,["ab12","cd34"],[["./ab12.js",1],["./cd34.js"]],0);var d=1;',
    );

    expect(chunk.code).toBe("var d=1;");
  });

  test("gives up at once on a long table that never ends", () => {
    const source = `$l(import.meta.url,["a"],[${"[] ".repeat(5_000)}`;

    expect(cpuMsOf(() => expect(read(source).code).toBe(source.trim()))).toBeLessThan(1_000);
  });

  test("leaves a lazy import and text that only looks like an import where they are", () => {
    const code = 'var a=()=>import("./x.js"),b="import{c}from";';

    expect(read(code).imports).toEqual([]);
    expect(read(code).code).toBe(code);
  });

  test("sees a variable behind a spread, a template and an optional call, and not inside a longer name", () => {
    expect(read("var a=[...r];").uses("r")).toBe(true);
    // eslint-disable-next-line no-template-curly-in-string
    expect(read("var a=`${r}`;").uses("r")).toBe(true);
    expect(read("$r?.();").uses("$r")).toBe(true);
    expect(read("var ar=1,r1=2,$r=3;").uses("r")).toBe(false);
  });

  test("a variable called `as` is not used by an import of an outside package, and is by the code around one", () => {
    for (const clause of ["{useState as s}", "* as s ", "s,{useState as t}", "s,* as t "])
      expect(read(`import ${clause}from"react";s();`).uses("as")).toBe(false);
    expect(read('import{useState as s}from"react";as(s);').uses("as")).toBe(true);
    expect(read('var a=import.meta.url,b=as;import s from"react";s(a,b);').uses("as")).toBe(true);
    // eslint-disable-next-line no-template-curly-in-string
    expect(read('var a=`import{${as}}from"react"`;').uses("as")).toBe(true);
  });

  test("writes imports, exports and a specifier back", () => {
    expect(
      BundledChunk.importOf("./x.js", [
        { imported: "a", local: "b" },
        { imported: "c", local: "c" },
      ]),
    ).toBe('import{a as b,c}from"./x.js";');
    expect(BundledChunk.importOf("./x.js", [])).toBe('import"./x.js";');
    expect(BundledChunk.exportOf([{ imported: "default", local: "d" }])).toBe("export{d as default};");
    expect(BundledChunk.exportOf([])).toBe("");
    expect(BundledChunk.specifier("root.js", "chunks/a.js")).toBe("./chunks/a.js");
    expect(BundledChunk.specifier("chunks/a.js", "root.js")).toBe("../root.js");
    expect(BundledChunk.specifier("chunks/a.js", "chunks/b.js")).toBe("./b.js");
  });
});
