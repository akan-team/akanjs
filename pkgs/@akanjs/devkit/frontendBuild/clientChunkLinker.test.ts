import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import type { MetafileOutput } from "./clientBuildTypes";
import { ClientChunkLinker } from "./clientChunkLinker";
import { ClientRouteRoots } from "./clientRouteRoots";

const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((root) => TestFolders.remove(root)));
});

interface LinkFixture {
  files: Record<string, string>;
  /** The parts each route loads first, as `file#name`. */
  routes: Record<string, string[]>;
  late?: string[];
  minify?: boolean;
  /** Names left to the page's import map. */
  external?: string[];
  /** A folder under the temporary one to build in. */
  under?: string;
  /** The id each file opened by `import()` asks for its texts by. */
  lateTexts?: Record<string, string>;
}

const link = async ({
  files,
  routes,
  late = [],
  minify = true,
  external = [],
  under = "",
  lateTexts = {},
}: LinkFixture) => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "akan-link-")));
  roots.push(base);
  const root = path.join(base, under);
  const source = (name: string) => path.join(root, "src", name);
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(source(name), text)));
  const partOf = (reference: string) => {
    const [name = "", exported = ""] = reference.split("#");
    return { entry: source(name), file: source(name), names: [exported] };
  };
  const plan = ClientRouteRoots.plan([...new Set([...Object.values(routes).flat(), ...late])].map(partOf), {
    first: new Map(
      Object.entries(routes).map(([route, held]) => [route, held.map((reference) => partOf(reference).entry)]),
    ),
  });
  const rootFiles = new Map(plan.map((held, index) => [source(`root-${index}.js`), held]));
  await Promise.all([...rootFiles].map(([file, held]) => Bun.write(file, ClientRouteRoots.source(held))));
  const builtDir = path.join(root, "built");
  const outdir = path.join(root, "out");
  const result = await Bun.build({
    entrypoints: [...rootFiles.keys()],
    root: path.join(root, "src"),
    outdir: builtDir,
    target: "browser",
    splitting: true,
    minify,
    external,
    metafile: true,
    naming: { entry: "[name]-[hash].[ext]", chunk: "chunks/[hash].[ext]" },
  });
  const outputs = new Map(
    Object.entries(result.metafile?.outputs ?? {}).map(([file, info]) => [
      path.resolve(builtDir, file),
      info as MetafileOutput,
    ]),
  );
  const absOf = (input: string) => path.resolve(process.cwd(), input);
  const rootOutputs = new Map(
    [...outputs].flatMap(([file, { entryPoint }]) => {
      const held = entryPoint ? rootFiles.get(absOf(entryPoint)) : undefined;
      return held ? [[file, held] as const] : [];
    }),
  );
  const idByModule = new Map(Object.entries(lateTexts).map(([name, id]) => [source(name), id]));
  const linked = await ClientChunkLinker.link({
    lateTexts: new Map(
      [...outputs].flatMap(([file, { entryPoint }]) => {
        const id = entryPoint ? idByModule.get(absOf(entryPoint)) : undefined;
        return id ? [[file, id] as const] : [];
      }),
    ),
    builtDir,
    outdir,
    outputs,
    inputs: result.metafile?.inputs ?? {},
    absOf,
    starts: new Set(rootOutputs.keys()),
    roots: rootOutputs,
    minify,
  });
  const referenceOf = (reference: string) => {
    const [name = "", exported = ""] = reference.split("#");
    const found = linked.references.get(`${source(name)}#${exported}`);
    if (!found) throw new Error(`${reference} was not found`);
    return found;
  };
  const filesOf = (references: string[]) => {
    const reached = new Set(references.map((reference) => referenceOf(reference).chunk));
    for (const file of reached)
      for (const { path: imported, kind } of linked.outputs.get(file)?.imports ?? [])
        if (kind !== "dynamic-import") reached.add(imported);
    return [...reached];
  };
  return {
    linked,
    builtCount: outputs.size,
    referenceOf,
    filesOf,
    /** Loads the references one after another in a process of its own, and gives what the page printed. */
    run: async (references: string[], then = "") => {
      const page = path.join(root, `page-${Bun.randomUUIDv7()}.js`);
      const loads = references.map((reference, index) => {
        const { chunk, name } = referenceOf(reference);
        return `const m${index} = (await import(${JSON.stringify(chunk)}))[${JSON.stringify(name)}];`;
      });
      await Bun.write(page, `globalThis.log = [];\n${loads.join("\n")}\n${then}\nconsole.info(JSON.stringify(log));\n`);
      const child = Bun.spawn([process.execPath, "--no-env-file", page], { stdout: "pipe", stderr: "pipe" });
      const [out, error] = await Promise.all([
        Bun.readableStreamToText(child.stdout),
        Bun.readableStreamToText(child.stderr),
        child.exited,
      ]);
      if (child.exitCode !== 0) throw new Error(error);
      return JSON.parse(out) as string[];
    },
  };
};

const sharedOf = (outputs: ReadonlyMap<string, MetafileOutput>) =>
  [...outputs].find(([, { inputs = {} }]) => Object.keys(inputs).some((input) => input.endsWith("/big.js")))?.[0] ?? "";

const says = (name: string, imports: string[] = [], body = "") =>
  [...imports.map((file) => `import ${JSON.stringify(file)};`), `log.push(${JSON.stringify(name)});`, body].join("\n");

describe("ClientChunkLinker", () => {
  test("finds every reference in the chunk holding it, under the name it has there", async () => {
    const { run, filesOf } = await link({
      files: {
        "a.js":
          'import { mark } from "./shared.js";\nexport const A = () => "a " + mark();\nexport default () => "a default";\n',
        "b.js": 'import { mark } from "./shared.js";\nexport default () => "b " + mark();\n',
        "shared.js": 'export const mark = () => "shared";\n',
      },
      routes: {
        "/a": ["a.js#A", "a.js#default"],
        "/b": ["b.js#default"],
        "/ab": ["a.js#A", "a.js#default", "b.js#default"],
      },
    });

    expect(await run(["a.js#A", "a.js#default", "b.js#default"], "log.push(m0(), m1(), m2());")).toEqual([
      "a shared",
      "a default",
      "b shared",
    ]);
    expect(filesOf(["a.js#A"]).length).toBeLessThanOrEqual(2);
  });

  for (const minify of [true, false])
    test(`runs what a module imports for effect first, in the order it is written${minify ? "" : ", unminified"}`, async () => {
      const { run } = await link({
        files: {
          "setup.js": says("setup"),
          "register.js": says("register", ["./setup.js"]),
          "a.js": says("a", ["./register.js", "./theme.js"], "export const A = 1;"),
          "b.js": says("b", ["./register.js"], "export const B = 1;"),
          "theme.js": says("theme"),
        },
        routes: { "/a": ["a.js#A"], "/b": ["b.js#B"], "/ab": ["a.js#A", "b.js#B"] },
        minify,
      });

      expect(await run(["a.js#A"])).toEqual(["setup", "register", "theme", "a"]);
      expect(await run(["b.js#B"])).toEqual(["setup", "register", "b"]);
      expect(await run(["a.js#A", "b.js#B"])).toEqual(["setup", "register", "theme", "a", "b"]);
    });

  test("a file re-exporting another's component still runs what only it imports, whichever file that is in", async () => {
    const kit = {
      "button.js": "log.push('button');\nexport const Button = () => 'button';\n",
      "boot.js": says("boot"),
      "kit.js": 'import "./boot.js";\nexport { Button } from "./button.js";\n',
      "other.js": 'import { Button } from "./button.js";\nexport const Other = () => Button();\n',
      "extra.js": "export const Extra = 1;\n",
    };
    const inEntry = await link({ files: kit, routes: { "/kit": ["kit.js#Button"], "/other": ["other.js#Other"] } });
    const inChunk = await link({
      files: kit,
      routes: { "/kit": ["kit.js#Button"], "/kits": ["kit.js#Button", "extra.js#Extra"], "/other": ["other.js#Other"] },
    });

    expect((await inEntry.run(["kit.js#Button"], "log.push(m0());")).toSorted()).toEqual(["boot", "button", "button"]);
    expect(await inChunk.run(["kit.js#Button"], "log.push(m0());")).toEqual(["boot", "button", "button"]);
    for (const { run } of [inEntry, inChunk])
      expect(await run(["other.js#Other"], "log.push(m0());")).toEqual(["button", "button"]);
  });

  for (const minify of [true, false])
    test(`joins the small chunks lazy code splits off, and a lazy import still finds its module${minify ? "" : ", unminified"}`, async () => {
      const lazyCount = 4;
      const names = Array.from({ length: lazyCount }, (_, index) => `l${index}`);
      const { run, linked, builtCount, filesOf } = await link({
        files: {
          ...Object.fromEntries(names.map((name) => [`${name}.js`, `export const ${name} = () => "${name} lib";\n`])),
          ...Object.fromEntries(
            names.map((name) => [
              `lazy-${name}.js`,
              `import { ${name} } from "./${name}.js";\nexport const open = () => "lazy " + ${name}();\n`,
            ]),
          ),
          "page.js": [
            ...names.map((name) => `import { ${name} } from "./${name}.js";`),
            `export const Page = async () => [${names.map((name) => `${name}()`).join(", ")}, ...(await Promise.all([`,
            ...names.map((name) => `  import("./lazy-${name}.js").then((loaded) => loaded.open()),`),
            "]))];",
          ].join("\n"),
          "menu.js": `export const Menu = () => [${names.map((name) => `import("./lazy-${name}.js")`).join(", ")}];\n`,
        },
        routes: { "/page": ["page.js#Page"], "/menu": ["menu.js#Menu"] },
        minify,
      });

      expect(linked.outputs.size).toBeLessThan(builtCount);
      const files = filesOf(["page.js#Page"]).map((file) => Object.keys(linked.outputs.get(file)?.inputs ?? {}));
      expect(files).toHaveLength(3);
      expect(files.filter((inputs) => inputs.length === lazyCount)).toHaveLength(1);
      expect(await run(["page.js#Page"], "log.push(...(await m0()));")).toEqual([
        ...names.map((name) => `${name} lib`),
        ...names.map((name) => `lazy ${name} lib`),
      ]);
    });

  test("a page opening a part that takes a helper loads no store of another bundle, which other pages load beside it", async () => {
    const pages = Array.from({ length: 6 }, (_, index) => `page${index}.js#Page`);
    const page = `import { urlOf } from "./url.js";\nimport { Notes } from "./notes.store.js";\nexport const Page = () => [urlOf, Notes];\n`;
    const { linked } = await link({
      files: {
        "url.js": "export const urlOf = (path) => URL.parse(path);\n",
        "notes.store.js": `import { store } from "pkg/store";\nexport class Notes extends store("notes") {}\n`,
        ...Object.fromEntries(pages.map((reference) => [reference.split("#")[0], page])),
        "part.js": `import { urlOf } from "./url.js";\nexport const Part = () => urlOf("part-marker");\n`,
        "front.js": `export const Front = () => import("./part.js");\n`,
      },
      external: ["pkg/store"],
      routes: {
        "/front": ["front.js#Front"],
        ...Object.fromEntries(pages.map((held, index) => [`/p${index}`, [held]])),
      },
    });
    const textOf = async (file: string) => await Bun.file(file).text();
    const files = [...linked.outputs.keys()].filter((file) => file.endsWith(".js"));
    const texts = new Map(await Promise.all(files.map(async (file) => [file, await textOf(file)] as const)));
    const part = files.find((file) => texts.get(file)?.includes("part-marker"));
    if (!part) throw new Error("the part was not written");
    const loaded = new Set([part]);
    for (const file of loaded)
      for (const { path: imported, kind } of linked.outputs.get(file)?.imports ?? [])
        if (kind !== "dynamic-import" && texts.has(imported)) loaded.add(imported);

    expect(loaded.size).toBeGreaterThan(1);
    expect(files.filter((file) => texts.get(file)?.includes('"pkg/store"'))).toHaveLength(1);
    expect([...loaded].filter((file) => texts.get(file)?.includes('"pkg/store"'))).toEqual([]);
  });

  for (const minify of [true, false])
    test(`an import() gives its module once its texts are in too, however often it is opened${minify ? "" : ", unminified"}`, async () => {
      const { run } = await link({
        files: {
          "page.js":
            'export const openMemo = async () => (await import("./memo.js")).memo();\nexport const openPlain = () => import("./plain.js").then(({ plain }) => plain);\n',
          "memo.js":
            'log.push("memo runs");\nexport const memo = () => import("./inner.js").then(({ inner }) => "memo " + inner);\nexport const again = () => import("./memo.js");\n',
          "inner.js": 'export const inner = "inner";\n',
          "plain.js": 'export const plain = "plain";\n',
        },
        routes: { "/a": ["page.js#openMemo", "page.js#openPlain"] },
        lateTexts: { "memo.js": "memoId", "inner.js": "innerId" },
        minify,
      });

      const said = await run(
        ["page.js#openMemo", "page.js#openPlain"],
        `const gates = {};
globalThis.__AKAN_LATE_TEXTS__ = (id) => new Promise((resolve) => { log.push("asks " + id); gates[id] = () => { log.push("texts of " + id); resolve(); }; });
const until = async (read) => { while (!read()) await new Promise((resolve) => setTimeout(resolve, 0)); };
const opened = m0().then((text) => log.push(text));
await until(() => gates.memoId && log.includes("memo runs"));
gates.memoId();
await until(() => gates.innerId);
gates.innerId();
await opened;
log.push(await m1());
delete globalThis.__AKAN_LATE_TEXTS__;
log.push(await m0());`,
      );

      expect(said.filter((line) => line !== "memo runs")).toEqual([
        "asks memoId",
        "texts of memoId",
        "asks innerId",
        "texts of innerId",
        "memo inner",
        "plain",
        "memo inner",
      ]);
    });

  test("a joined chunk finds a chunk outside it whose path has a backslash", async () => {
    const names = ["l0", "l1", "l2", "l3"];
    const { run, linked, builtCount } = await link({
      under: "z\\s9",
      files: {
        "base.js": 'export const base = () => "base";\n',
        ...Object.fromEntries(
          names.map((name) => [
            `${name}.js`,
            `import { base } from "./base.js";\nexport const ${name} = () => "${name} " + base();\n`,
          ]),
        ),
        ...Object.fromEntries(
          names.map((name) => [
            `lazy-${name}.js`,
            `import { ${name} } from "./${name}.js";\nexport const open = () => "lazy " + ${name}();\n`,
          ]),
        ),
        "page.js": [
          ...names.map((name) => `import { ${name} } from "./${name}.js";`),
          `export const Page = async () => [${names.map((name) => `${name}()`).join(", ")}, ...(await Promise.all([`,
          ...names.map((name) => `  import("./lazy-${name}.js").then((loaded) => loaded.open()),`),
          "]))];",
        ].join("\n"),
        "menu.js": `import { base } from "./base.js";\nexport const Menu = () => [base(), ${names.map((name) => `import("./lazy-${name}.js")`).join(", ")}];\n`,
      },
      routes: { "/page": ["page.js#Page"], "/menu": ["menu.js#Menu"] },
    });

    expect(linked.outputs.size).toBeLessThan(builtCount);
    expect(await run(["page.js#Page"], "log.push(...(await m0()));")).toEqual([
      ...names.map((name) => `${name} base`),
      ...names.map((name) => `lazy ${name} base`),
    ]);
    expect(await run(["menu.js#Menu"], "log.push(m0()[0]);")).toEqual(["base"]);
  });

  test("a lazy chunk is told of the files it needs that the page has not loaded", async () => {
    const big = `/* ${"x".repeat(10)} */ export const big = ${JSON.stringify("y".repeat(20_000))};\n`;
    const { linked, referenceOf, run } = await link({
      files: {
        "big.js": big,
        "one.js": 'import { big } from "./big.js";\nexport const one = () => big;\n',
        "two.js": 'import { big } from "./big.js";\nexport const two = () => big + 2;\n',
        "page.js": 'export const Page = () => [import("./one.js"), import("./two.js")];\n',
      },
      routes: { "/page": ["page.js#Page"] },
    });

    const text = await Bun.file(referenceOf("page.js#Page").chunk).text();
    const rows = JSON.parse(text.match(/import\.meta,(\[\[.*?\]\]),f,l/)?.[1] ?? "[]") as [string, ...number[]][];
    const files = new Set([...linked.outputs.keys()].map((file) => path.basename(file)));
    expect(rows).toHaveLength(3);
    for (const [file] of rows) expect(files.has(path.basename(file))).toBe(true);
    expect(rows.filter(([, ...needed]) => needed.length === 1)).toHaveLength(2);

    const opened = "log.push((await Promise.all(m0())).map((held) => Object.keys(held).join()).join());";
    expect(await run(["page.js#Page"], opened)).toEqual(["one,two"]);
    const asked = await run(
      ["page.js#Page"],
      `globalThis.__AKAN_LATE__ = async ({ url }, rows, file, load) => {
        const [, ...needs] = rows.find(([late]) => late === file);
        log.push(needs.map((index) => new URL(rows[index][0], url).href).join());
        return await load();
      };
      ${opened}`,
    );
    const shared = Bun.pathToFileURL(sharedOf(linked.outputs)).href;
    expect(asked).toEqual([shared, shared, "one,two"]);
  });

  test("a part asks for its files and its texts at once, and is there when both are, whichever comes last", async () => {
    const { run } = await link({
      files: {
        "part.js": 'log.push("part runs");\nexport const part = "part";\n',
        "page.js": 'export const open = () => import("./part.js").then(({ part }) => part);\n',
      },
      routes: { "/a": ["page.js#open"] },
      lateTexts: { "part.js": "partId" },
    });

    const said = await run(
      ["page.js#open"],
      `const gates = {};
const gate = (name) => new Promise((resolve) => { log.push("asks for " + name); gates[name] = resolve; });
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
globalThis.__AKAN_LATE__ = async (chunk, rows, file, load) => { await gate("files"); return await load(); };
globalThis.__AKAN_LATE_TEXTS__ = (id) => gate("texts of " + id);
for (const order of [["files", "texts of partId"], ["texts of partId", "files"]]) {
  const opened = m0().then((part) => log.push(part));
  for (const name of order) { gates[name](); log.push(name + " in"); await settled(); }
  await opened;
}`,
    );

    const asks = ["asks for texts of partId", "asks for files"];
    expect(said).toEqual([
      ...[...asks, "files in", "part runs", "texts of partId in", "part"],
      ...[...asks, "texts of partId in", "files in", "part"],
    ]);
  });

  test("a lazy chunk is told of another bundle's files it needs by name, without those its opener imports", async () => {
    const { referenceOf } = await link({
      files: {
        "map.js": 'import { use } from "react";\nimport { draw } from "map";\nexport const map = () => draw(use);\n',
        "page.js": 'import { use } from "react";\nexport const Page = () => [use, import("./map.js")];\n',
      },
      routes: { "/page": ["page.js#Page"] },
      external: ["react", "map"],
    });

    const text = await Bun.file(referenceOf("page.js#Page").chunk).text();
    const rows = JSON.parse(text.match(/import\.meta,(\[\[.*?\]\]),f,l/)?.[1] ?? "[]");
    expect(rows).toEqual([[expect.stringMatching(/^\.\/.+\.js$/), 1], ["map"]]);
  });

  test("a component's needs load first also where a lazy file takes from the chunk holding the component", async () => {
    const { run } = await link({
      files: {
        "store.js": says("store"),
        "banner.js": 'import "./store.js";\nexport const Banner = () => "banner";\n',
        "page.js": 'export { Banner } from "./banner.js";\n',
        "words.js": 'export const words = () => "words";\n',
        "live.js":
          'import { words } from "./words.js";\nexport const Live = async () => words() + (await import("./card.js")).card();\n',
        "card.js": 'import { words } from "./words.js";\nexport const card = () => " card " + words();\n',
        "other.js": 'import "./store.js";\nexport const Other = 1;\n',
        "extra.js": "export const Extra = 1;\n",
      },
      routes: {
        "/a": ["page.js#Banner", "live.js#Live"],
        "/b": ["page.js#Banner", "live.js#Live", "extra.js#Extra"],
        "/c": ["other.js#Other"],
      },
    });

    expect(await run(["page.js#Banner"], "log.push(m0());")).toEqual(["store", "banner"]);
    expect(await run(["page.js#Banner", "live.js#Live"], "log.push(await m1());")).toEqual([
      "store",
      "words card words",
    ]);
  });

  //? `both.js` is why: Bun leaves a lazy file out of a chunk's entries only where that puts the chunk in with another.
  test("a component's needs load first also where what it needs opens it with import() and has run by then", async () => {
    const { run } = await link({
      files: {
        "store.js": says("store", [], 'export const open = async () => (await import("./card.js")).Card();'),
        "card.js": says("card", ["./store.js"], 'export const Card = () => "card shown";'),
        "both.js": "export const both = 1;\n",
        "list.js":
          'import { open } from "./store.js";\nimport "./both.js";\nexport const List = async () => "list, " + (await open());\n',
        "page.js":
          'import { Card } from "./card.js";\nimport "./both.js";\nexport const Page = async () => Card() + ", " + (await (await import("./store.js")).open());\n',
      },
      routes: { "/list": ["list.js#List"], "/page": ["page.js#Page"] },
    });

    expect(await run(["page.js#Page"], "log.push(await m0());")).toEqual(["store", "card", "card shown, card shown"]);
    expect(await run(["list.js#List"], "log.push(await m0());")).toEqual(["store", "card", "list, card shown"]);
  });

  test("a lazy file holding what opens it again opens itself under the name it is written by", async () => {
    const { run } = await link({
      files: {
        "page.js": 'export const Page = async () => (await import("./thread.js")).Thread(2);\n',
        "thread.js": 'import { reply } from "./reply.js";\nexport const Thread = (depth) => reply(depth);\n',
        "reply.js":
          'export const reply = async (depth) => depth ? "in " + (await (await import("./thread.js")).Thread(depth - 1)) : "end";\n',
      },
      routes: { "/a": ["page.js#Page"] },
    });

    expect(await run(["page.js#Page"], "log.push(await m0());")).toEqual(["in in end"]);
  });

  test("records a file that only re-exports under the chunk that serves it", async () => {
    const { linked, referenceOf } = await link({
      files: {
        "button.js": "export const Button = () => 'button';\n",
        "boot.js": says("boot"),
        "kit.js": 'import "./boot.js";\nexport { Button } from "./button.js";\n',
        "other.js": 'import { Button } from "./button.js";\nexport const Other = () => Button();\n',
        "extra.js": "export const Extra = 1;\n",
      },
      routes: {
        "/kit": ["kit.js#Button"],
        "/kits": ["kit.js#Button", "extra.js#Extra"],
        "/other": ["other.js#Other"],
      },
    });
    const holding = [...linked.outputs].flatMap(([file, { inputs = {} }]) =>
      Object.keys(inputs).some((input) => input.endsWith("/kit.js")) ? [file] : [],
    );

    expect(holding).toEqual([referenceOf("kit.js#Button").chunk]);
  });

  test("a change renames the files leading to it and leaves the others cached", async () => {
    const build = async (mark: string) => {
      const { linked, referenceOf } = await link({
        files: {
          "a.js": 'import { mark } from "./mark.js";\nexport const A = () => mark;\n',
          "mark.js": `export const mark = ${JSON.stringify(mark)};\n`,
          "b.js": 'import { mark } from "./mark.js";\nexport const B = () => [mark];\n',
          "c.js": 'export const C = () => "c";\n',
        },
        routes: { "/a": ["a.js#A"], "/b": ["b.js#B"], "/c": ["c.js#C"] },
      });
      expect(linked.outputs.size).toBeGreaterThan(3);
      return ["a.js#A", "b.js#B", "c.js#C"].map((reference) => path.basename(referenceOf(reference).chunk));
    };
    const [before, same, after] = [await build("one"), await build("one"), await build("two")];

    expect(same).toEqual(before);
    expect(after[0]).not.toBe(before[0] ?? "");
    expect(after[1]).not.toBe(before[1] ?? "");
    expect(after[2]).toBe(before[2] ?? "");
  });

  test("a file Bun leaves nothing in, as it only re-exports, is joined to none and loaded by no page", async () => {
    const { linked, filesOf } = await link({
      files: {
        "button.js": "export const Button = () => 'button';\n",
        "boot.js": says("boot"),
        "kit.js": 'import "./boot.js";\nexport { Button } from "./button.js";\n',
        "other.js":
          'import "./boot.js";\nimport { Button } from "./button.js";\nexport const Other = () => Button();\n',
        "extra.js": "export const Extra = 1;\n",
      },
      routes: {
        "/kit": ["kit.js#Button"],
        "/kits": ["kit.js#Button", "extra.js#Extra"],
        "/other": ["other.js#Other"],
      },
    });
    const isEmpty = async (file: string) => (await Bun.file(file).text()).trim() === "";
    const written = [...linked.outputs.keys()];
    const emptiness = await Promise.all(written.map(isEmpty));
    const empty = written.filter((_file, index) => emptiness[index]);
    const loaded = ["kit.js#Button", "extra.js#Extra", "other.js#Other"].flatMap((reference) => filesOf([reference]));

    expect(empty).toHaveLength(1);
    expect(loaded).not.toContain(empty[0] ?? "");
  });

  test("a component no route loads first is in no file a route loads", async () => {
    const { run, filesOf } = await link({
      files: {
        "a.js": 'export const A = () => "a";\n',
        "late.js": 'export const Late = () => "late-marker";\n',
      },
      routes: { "/a": ["a.js#A"] },
      late: ["late.js#Late"],
    });

    const texts = await Promise.all(filesOf(["a.js#A"]).map((file) => Bun.file(file).text()));
    expect(texts.join("")).not.toContain("late-marker");
    expect(await run(["late.js#Late"], "log.push(m0());")).toEqual(["late-marker"]);
  });

  test("small files two entries of the same routes share are joined, and one fewer routes load stays apart", async () => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), "akan-link-")));
    roots.push(base);
    const source = (name: string) => path.join(base, "src", name);
    const files = {
      "one.js": "globalThis.log.push('one');\nexport const one = 1;\n",
      "two.js": 'import { one } from "./one.js";\nglobalThis.log.push("two");\nexport const two = one + 1;\n',
      "rare.js": 'globalThis.log.push("rare");\nexport const rare = 1;\n',
      "runtime.js": 'import { two } from "./two.js";\nexport const runtime = () => two;\n',
      "client.js":
        'import { one } from "./one.js";\nimport { two } from "./two.js";\nexport const client = () => one + two;\n',
      "client2.js": 'import { one } from "./one.js";\nexport const client2 = () => one;\n',
      "store.js": 'import { rare } from "./rare.js";\nexport const store = () => rare;\n',
      "agent.js": 'import { rare } from "./rare.js";\nexport const agent = () => rare;\n',
    };
    await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(source(name), text)));
    const everywhere = ["/a", "/b"];
    const routes = { runtime: everywhere, client: everywhere, client2: everywhere, store: ["/b"], agent: ["/b"] };
    const builtDir = path.join(base, "built");
    const result = await Bun.build({
      entrypoints: Object.keys(routes).map((name) => source(`${name}.js`)),
      outdir: builtDir,
      target: "browser",
      splitting: true,
      metafile: true,
      naming: { entry: "[name].[ext]", chunk: "chunks/[hash].[ext]" },
    });
    const outputs = new Map(
      Object.entries(result.metafile?.outputs ?? {}).map(([file, info]) => [
        path.resolve(builtDir, file),
        info as MetafileOutput,
      ]),
    );
    const entryOf = (name: string) => path.join(builtDir, `${name}.js`);
    const linked = await ClientChunkLinker.link({
      builtDir,
      outdir: path.join(base, "out"),
      outputs,
      inputs: result.metafile?.inputs ?? {},
      absOf: (input) => path.resolve(process.cwd(), input),
      starts: new Set(Object.keys(routes).map(entryOf)),
      roots: new Map(),
      routesByEntry: new Map(Object.entries(routes).map(([name, held]) => [entryOf(name), held])),
      minify: true,
    });
    const loadedBy = (name: string) =>
      linked.outputs.get(linked.entries.get(entryOf(name)) ?? "")?.imports.map(({ path: file }) => file) ?? [];

    expect(outputs.size).toBe(8);
    expect(linked.outputs.size).toBe(7);
    expect(new Set([...loadedBy("runtime"), ...loadedBy("client"), ...loadedBy("client2")]).size).toBe(1);
    expect(loadedBy("store")).toEqual(loadedBy("agent"));
    expect(loadedBy("store")).not.toEqual(loadedBy("client"));
    const page = path.join(base, "page.js");
    const loads = Object.keys(routes).map(
      (name) => `log.push((await import(${JSON.stringify(linked.entries.get(entryOf(name)))})).${name}());`,
    );
    await Bun.write(page, `globalThis.log = [];\n${loads.join("\n")}\nconsole.info(JSON.stringify(log));\n`);
    const child = Bun.spawnSync([process.execPath, "--no-env-file", page]);
    expect(JSON.parse(child.stdout.toString())).toEqual(["one", "two", 2, 3, 1, "rare", 1, 1]);
  });
});
