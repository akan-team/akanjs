import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LateImports } from "./lateImports";

const write = (code: string) => LateImports.write(code, (file) => file === "./x.js").code;
const late = '__akanLate("./x.js",()=>import("./x.js"))';
const bun = '(o("x"),import("./x.js"))';

describe("LateImports.write", () => {
  test("the call for a file that brings its texts asks for them beside its files, wherever the import() stands", () => {
    const textsOf = (file: string) => (file === "./x.js" ? "xTexts" : undefined);
    const written = (code: string) => LateImports.write(code, () => true, textsOf);
    const withTexts = '__akanLate("./x.js",()=>import("./x.js"),globalThis.__AKAN_LATE_TEXTS__?.("xTexts"))';
    expect(written(`let a=await${bun};`)).toMatchObject({ code: `let a=await(${withTexts});`, hasTexts: true });
    expect(written(`f${bun}`).code).toBe(`f(o("x"),${withTexts})`);
    expect(written('import("./x.js")').code).toBe(withTexts);
    expect(written('import("./y.js")')).toMatchObject({
      code: '__akanLate("./y.js",()=>import("./y.js"))',
      hasTexts: false,
    });
  });

  test.each([
    [`let a=await${bun};`, `let a=await(${late});`],
    [`let a=await ${bun};`, `let a=await ${late};`],
    [`await(await${bun}).late`, `await(await(${late})).late`],
    [`()=>void${bun}.then(s)`, `()=>void(${late}).then(s)`],
    [`if(a)return${bun};`, `if(a)return(${late});`],
    [`else${bun}.then(s)`, `else(${late}).then(s)`],
    [`()=>${bun}`, `()=>${late}`],
    [`c??=${bun}`, `c??=${late}`],
    [`[${bun},b]`, `[${late},b]`],
    [`if${bun}s()`, `if(${late})s()`],
  ])("%s keeps its keyword apart from the call", (code, written) => {
    expect(write(code)).toBe(written);
  });

  test.each([
    ["await", `async()=>{await${bun}}`],
    ["return", `()=>{return${bun}}`],
    ["yield", `function*(){yield${bun}}`],
    ["yield*", `function*(){yield*${bun}}`],
    ["void", `()=>{void${bun}}`],
    ["typeof", `()=>typeof${bun}`],
    ["delete", `()=>delete${bun}`],
    ["throw", `()=>{throw${bun}}`],
    ["in", `(a)=>a in${bun}`],
    ["instanceof", `(a)=>a instanceof${bun}`],
    ["of", `()=>{for(const a of${bun});}`],
    ["case", `(a)=>{switch(a){case${bun}:}}`],
    ["else", `(a)=>{if(a);else${bun}}`],
    ["do", `(a)=>{do${bun};while(a)}`],
    ["extends", `()=>class extends${bun}{}`],
    ["new", `()=>new${bun}`],
    ["if", `(a)=>{if${bun}a()}`],
    ["...", `(a)=>[...${bun}]`],
    ["... alone", '(a)=>[...import("./x.js")]'],
  ])("%s before it leaves code that runs the late import", (_word, code) => {
    const written = `const run=${write(code)};`;

    expect(written).toMatch(/(?<![\w$])__akanLate\(/);
    expect(new Bun.Transpiler({ loader: "js" }).scan(written).imports.map(({ kind }) => kind)).toEqual([
      "dynamic-import",
    ]);
  });

  test.each([[`all${bun}`], [`a.await${bun}`], [`$${bun}`], [`f()${bun}`], [`f[0]${bun}`]])(
    "%s is a call and keeps its first argument",
    (code) => {
      expect(write(code)).toBe(code.replace('import("./x.js")', late));
    },
  );

  test("leaves a file of another bundle as it was", () => {
    expect(write('await(o("y"),import("./y.js"))')).toBe('await(o("y"),import("./y.js"))');
  });
});

describe("a minified bundle", () => {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "late-imports-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("runs each late import after it is written anew", async () => {
    const sources = {
      "shared.ts":
        "export const shared = (x: string) => 'shared ' + x; export const said: string[] = []; export const say = (x: string) => { said.push(x); return x; };",
      "late.ts": 'import { shared } from "./shared"; export const late = shared("late");',
      "second.ts":
        'import { shared } from "./shared"; export const go = () => import("./late").then(() => shared("second"));',
      "entry.ts": `import { said, say } from "./shared";
        const both = async (a: string, b: Promise<{ late: string }>) => [a, (await b).late];
        const open = async (isDirect: boolean) => { if (isDirect) return import("./late"); else await import("./late"); return null; };
        const { late } = await import("./late");
        said.push(late, (await (await import("./late")).late), ...(await both(say("title"), import("./late"))));
        for (const key of Object.keys(await import("./late"))) said.push(key);
        said.push(String((await open(true))?.late), String(await open(false)), typeof import("./late"));
        const later = () => void import("./late").then((module) => { said.push(module.late); console.log(JSON.stringify(said)); });
        later();`,
    };
    for (const [name, source] of Object.entries(sources)) await Bun.write(path.join(root, "src", name), source);
    const { outputs } = await Bun.build({
      entrypoints: ["entry.ts", "second.ts"].map((name) => path.join(root, "src", name)),
      outdir: path.join(root, "out"),
      splitting: true,
      minify: true,
      target: "browser",
    });
    const files = new Set(outputs.map((output) => `./${path.basename(output.path)}`));
    let written = 0;
    for (const output of outputs) {
      const { code, hasLate } = LateImports.write(await output.text(), (file) => files.has(file));
      if (hasLate) written++;
      await Bun.write(output.path, hasLate ? `const __akanLate=(f,l)=>l();${code}` : code);
    }
    const said = await Bun.$`${process.execPath} ${path.join(root, "out", "entry.js")}`.json();

    expect(written).toBe(2);
    expect(said).toEqual([
      "title",
      "shared late",
      "shared late",
      "title",
      "shared late",
      "late",
      "shared late",
      "null",
      "object",
      "shared late",
    ]);
  });
});
