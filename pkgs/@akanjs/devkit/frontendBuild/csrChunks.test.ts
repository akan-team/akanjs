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
