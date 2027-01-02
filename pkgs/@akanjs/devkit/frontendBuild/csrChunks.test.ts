import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { CSR_NONCE_PLACEHOLDER } from "akanjs/server/csrChunks";
import { tempDirs } from "../test/testHelpers";
import { CsrChunks } from "./csrChunks";

const makeTempRoot = tempDirs("akan-csr-chunks-");

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

const page = (entry: string) =>
  `<!doctype html><html><head><base href="/" />${CsrChunks.nonceMeta}</head><body><script type="module" src="./${entry}"></script></body></html>`;

const buildTwoPages = async () => {
  const root = await makeTempRoot();
  const src = path.join(root, "src");
  await write(path.join(src, "index.html"), page("index.ts"));
  await write(path.join(src, "shop.html"), page("shop.ts"));
  await write(path.join(src, "shared.ts"), 'export const shared = () => "shared";\n');
  await write(
    path.join(src, "home.ts"),
    'import { shared } from "./shared";\nexport default () => "home " + shared();\n',
  );
  await write(
    path.join(src, "list.ts"),
    'import { shared } from "./shared";\nexport default async () => "list " + shared() + (await import("./row")).default;\n',
  );
  await write(path.join(src, "row.ts"), 'export default "row";\n');
  await write(path.join(src, "cart.ts"), 'export default "cart";\n');
  await write(
    path.join(src, "index.ts"),
    'import { shared } from "./shared";\nglobalThis.pages = { home: () => import("./home"), list: () => import("./list"), shared };\n',
  );
  await write(
    path.join(src, "shop.ts"),
    'import { shared } from "./shared";\nglobalThis.pages = { cart: () => import("./cart"), shared };\n',
  );
  const out = path.join(root, "csr");
  const result = await Bun.build({
    ...CsrChunks.bundleOptions,
    entrypoints: [path.join(src, "index.html"), path.join(src, "shop.html")],
    root: src,
    outdir: out,
    target: "browser",
    minify: true,
  });
  if (!result.success) throw new Error(result.logs.map((log) => log.message).join("\n"));
  const scripts = result.outputs
    .map((output) => path.relative(out, output.path).split(path.sep).join("/"))
    .filter((file) => file.endsWith(".js"));
  return { out, scripts };
};

describe("CsrChunks", () => {
  test("names every script of a split build by its hash alone, under the chunk folder", async () => {
    const { scripts } = await buildTwoPages();

    expect(scripts.length).toBeGreaterThanOrEqual(7);
    for (const script of scripts) expect(script).toMatch(/^_akan\/csr\/[a-z0-9]+\.js$/);
  });

  test("finds the chunks one page can ever load, through static and dynamic imports", async () => {
    const { out, scripts } = await buildTwoPages();
    const index = await CsrChunks.reachedFrom(out, await Bun.file(path.join(out, "index.html")).text());
    const shop = await CsrChunks.reachedFrom(out, await Bun.file(path.join(out, "shop.html")).text());
    const holding = async (files: string[], text: string) => {
      const texts = await Promise.all(files.map((file) => Bun.file(path.join(out, file)).text()));
      return texts.some((chunk) => chunk.includes(text));
    };

    expect([...new Set([...index, ...shop])].sort()).toEqual([...scripts].sort());
    expect(await holding(index, '"row"')).toBe(true);
    expect(await holding(index, '"cart"')).toBe(false);
    expect(await holding(shop, '"cart"')).toBe(true);
    expect(await holding(shop, '"row"')).toBe(false);
  });

  test("has each chunk ask for the files a late one needs beyond what the document starts with", async () => {
    const root = await makeTempRoot();
    const out = path.join(root, "csr");
    const both = 'import { started } from "./started";\nimport { shared } from "./shared";\n';
    await write(path.join(root, "index.html"), page("index.ts"));
    await write(path.join(root, "started.ts"), 'export const started = () => "started";\n');
    await write(path.join(root, "shared.ts"), 'export const shared = () => "shared";\n');
    await write(path.join(root, "one.ts"), `${both}export default () => "one " + started() + shared();\n`);
    await write(path.join(root, "two.ts"), `${both}export default () => "two " + started() + shared();\n`);
    await write(
      path.join(root, "index.ts"),
      'import { started } from "./started";\nglobalThis.pages = { one: () => import("./one"), two: () => import("./two"), started };\n',
    );
    await Bun.build({
      ...CsrChunks.bundleOptions,
      entrypoints: [path.join(root, "index.html")],
      root,
      outdir: out,
      target: "browser",
      minify: true,
    });
    await CsrChunks.writeLateImports(out);
    const script = path.join(root, "run.js");
    await write(
      script,
      `const [entry] = ${JSON.stringify(await Bun.file(path.join(out, "index.html")).text())}.match(/_akan\\/csr\\/[a-z0-9]+\\.js/);
      await import(${JSON.stringify(`${out}/`)} + entry);
      const said = [(await pages.one()).default()];
      globalThis.__AKAN_LATE__ = async (chunk, rows, file, load) => {
        const [, ...needs] = rows.find(([late]) => late === file);
        said.push(...needs.map((index) => rows[index][0]));
        return await load();
      };
      said.push((await pages.two()).default());
      console.log(JSON.stringify(said));`,
    );
    const [one, shared, two, ...more] = await Bun.$`${process.execPath} ${script}`.json();

    expect([one, two, more]).toEqual(["one startedshared", "two startedshared", []]);
    expect(await Bun.file(path.join(out, "_akan/csr", shared)).text()).toContain('"shared"');
  });

  test("has a late chunk wait for the descriptions it or a file it needs adds to the start's, which the entry names", async () => {
    const root = await makeTempRoot();
    const out = path.join(root, "csr");
    await write(path.join(root, "index.html"), page("index.ts"));
    await write(path.join(root, "form.ts"), 'export const form = (l) => l("user.name.desc") + l("user.name");\n');
    for (const name of ["signUp", "profile"])
      await write(
        path.join(root, `${name}.ts`),
        `import { form } from "./form";\nexport default (l) => "${name}" + form(l) + l("${name}.title.desc") + l("app.title.desc");\n`,
      );
    await write(
      path.join(root, "table.ts"),
      `export default (l, name) => l(\`\${name}.title.desc\`) + l("a.b.desc");\n`,
    );
    await write(path.join(root, "plain.ts"), 'export default (l) => l("user.name") + "asc" + "desc";\n');
    await write(
      path.join(root, "index.ts"),
      `globalThis.pages = { signUp: () => import("./signUp"), profile: () => import("./profile"), table: () => import("./table"), plain: () => import("./plain"), layout: (l) => l("app.title.desc") };\n`,
    );
    await Bun.build({
      ...CsrChunks.bundleOptions,
      entrypoints: [path.join(root, "index.html")],
      root,
      outdir: out,
      target: "browser",
      minify: true,
    });
    await CsrChunks.writeLateImports(out);
    const script = path.join(root, "run.js");
    await write(
      script,
      `const [entry] = ${JSON.stringify(await Bun.file(path.join(out, "index.html")).text())}.match(/_akan\\/csr\\/[a-z0-9]+\\.js/);
      const said = [];
      globalThis.__AKAN_LATE_TEXTS__ = async (groups) => {
        await Bun.sleep(5);
        said.push(groups);
      };
      await import(${JSON.stringify(`${out}/`)} + entry);
      for (const name of ["signUp", "profile", "table", "plain"]) {
        await pages[name]();
        said.push(name);
      }
      console.log(JSON.stringify([globalThis.__AKAN_START_TEXTS__, said]));`,
    );

    expect(await Bun.$`${process.execPath} ${script}`.json()).toEqual([
      "app#desc",
      ["signUp#desc,user#desc", "signUp", "profile#desc,user#desc", "profile", "*#desc", "table", "plain"],
    ]);
  });

  test("marks the tags that load a chunk for a response's nonce, and no other tag", async () => {
    const { out } = await buildTwoPages();
    const built = await Bun.file(path.join(out, "index.html")).text();
    const stamped = CsrChunks.stamp(`${built}<script src="https://example.com/widget.js"></script>`);
    const loading = [...stamped.matchAll(/<(?:script|link)\b[^>]*_akan\/csr\/[^>]*>/g)].map(([tag]) => tag);

    expect(loading.length).toBeGreaterThanOrEqual(2);
    for (const tag of loading) expect(tag).toContain(`nonce="${CSR_NONCE_PLACEHOLDER}"`);
    expect(stamped).toContain('<script src="https://example.com/widget.js">');
    expect(stamped.split(CSR_NONCE_PLACEHOLDER)).toHaveLength(loading.length + 2);
  });
});
