import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import { tempDirs, writeText } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { CsrBundle } from "./csrBundle";
import { CsrChunks } from "./csrChunks";
import { CsrDictionaryFiles } from "./csrDictionaryFiles";

const tempRoot = tempDirs("akan-csr-dictionary-");
const i18n = { defaultLocale: "en", locales: ["en", "ko"] };
const allDictionary = {
  en: {
    app: { title: { t: "Title" }, onlyEnglish: { t: "Only English" } },
    post: {
      title: { t: "Title", desc: { t: "Shown in lists" } },
      signal: { createPost: { t: "Create", desc: { t: "Creates a post" } } },
    },
  },
  ko: { app: { title: { t: "제목" } }, post: { signal: { createPost: { t: "만들기", desc: { t: "글을 만든다" } } } } },
};
const dictSource = `export const getAllDictionary = () => (${JSON.stringify(allDictionary)});\n`;

const makeApp = async (source?: string) => {
  const root = await tempRoot();
  const cwdPath = path.join(root, "apps/demo");
  if (source) await writeText(path.join(cwdPath, "lib/dict.ts"), source);
  const app = {
    cwdPath,
    workspace: { workspaceRoot: root },
    dist: { cwdPath: path.join(root, "dist") },
    getPublicEnv: () => ({}),
  } as unknown as App;
  return { app, cwdPath, csrDir: path.join(root, "csr") };
};

interface FileModule {
  lang: string;
  default: Record<string, Record<string, unknown>>;
  parts?: Record<string, string>;
  part?: string;
}
const read = async (csrDir: string, url: string) => (await import(path.join(csrDir, url))) as FileModule;

describe("CsrDictionaryFiles", () => {
  test("writes each locale's texts to a file beside the chunks, its API descriptions to a part the file names", async () => {
    const { app, csrDir } = await makeApp(dictSource);
    const files = await CsrDictionaryFiles.of(app, i18n);
    await files?.write(csrDir);

    expect(Object.keys(files?.urls ?? {})).toEqual(["en", "ko"]);
    for (const url of Object.values(files?.urls ?? {})) expect(url).toMatch(/^\/_akan\/csr\/[a-z0-9]+\.js$/);
    const ko = await read(csrDir, files?.urls.ko ?? "");
    expect(ko.lang).toBe("ko");
    expect(ko.default.app).toEqual({ title: { t: "제목" }, onlyEnglish: { t: "Only English" } });
    expect(ko.default.post).toEqual({ title: { t: "Title" }, signal: { createPost: { t: "만들기" } } });
    const api = await read(csrDir, ko.parts?.api ?? "");
    expect(api.part).toBe("api");
    expect(api.default).toEqual({ post: { signal: { createPost: { desc: { t: "글을 만든다" } } } } });
    expect(await readdir(path.join(csrDir, CsrChunks.dir))).toHaveLength(6);
  });

  test("keeps a module's errors in the locale's one file, and writes its descriptions to a part that file names", async () => {
    const memo = {
      title: { t: "Title", desc: { t: "What it is called" } },
      error: { gone: { t: "It is gone" } },
      modelDesc: { t: "A note" },
    };
    const { app, csrDir } = await makeApp(
      `export const getAllDictionary = () => (${JSON.stringify({ en: { memo } })});`,
    );
    const files = await CsrDictionaryFiles.of(app, { defaultLocale: "en", locales: ["en"] });
    await files?.write(csrDir);

    const module = await read(csrDir, files?.urls.en ?? "");
    expect(module.default).toEqual({
      memo: { title: { t: "Title" }, error: { gone: { t: "It is gone" } }, modelDesc: { t: "A note" } },
    });
    expect(Object.keys(module.parts ?? {})).toEqual(["memo#desc"]);
    expect((await read(csrDir, module.parts?.["memo#desc"] ?? "")).default).toEqual({
      memo: { title: { desc: { t: "What it is called" } } },
    });
  });

  test("fills a part with the descriptions of small modules, and gives a large one a part of its own", async () => {
    const described = (bytes: number) => ({ title: { t: "Title", desc: { t: "x".repeat(bytes) } } });
    const en = { a: described(40), b: described(20_000), c: described(60), d: described(80), e: { title: { t: "E" } } };
    const { app, csrDir } = await makeApp(`export const getAllDictionary = () => (${JSON.stringify({ en })});`);
    const files = await CsrDictionaryFiles.of(app, { defaultLocale: "en", locales: ["en"] });
    await files?.write(csrDir);

    const { parts = {} } = await read(csrDir, files?.urls.en ?? "");
    const held = await Promise.all(
      [...new Set(Object.values(parts))].map(async (url) => Object.keys((await read(csrDir, url)).default)),
    );
    expect(Object.keys(parts)).toEqual(["a#desc", "b#desc", "c#desc", "d#desc"]);
    expect(held).toEqual([["a"], ["b"], ["c", "d"]]);
  });

  test("names a file by its texts, so a build that changed none writes the same URLs", async () => {
    const first = await makeApp(dictSource);
    const second = await makeApp(dictSource);
    const changed = await makeApp(dictSource.replace("제목", "머리말"));
    const urlsOf = async ({ app }: { app: App }) => (await CsrDictionaryFiles.of(app, i18n))?.urls;

    expect(await urlsOf(second)).toEqual(await urlsOf(first));
    expect((await urlsOf(changed))?.en).toBe((await urlsOf(first))?.en ?? "");
    expect((await urlsOf(changed))?.ko).not.toBe((await urlsOf(first))?.ko);
  });

  test("is reached from a document whose entry names the locales' files, each locale's parts through its file", async () => {
    const { app, csrDir } = await makeApp(dictSource);
    const files = await CsrDictionaryFiles.of(app, i18n);
    await files?.write(csrDir);
    await writeText(
      path.join(csrDir, CsrChunks.dir, "entry0.js"),
      `boot({dictionaries:${JSON.stringify(files?.urls)}});\n`,
    );
    const html = `<script type="module" src="./${CsrChunks.dir}/entry0.js"></script>`;

    const reached = await CsrChunks.reachedFrom(csrDir, html);
    const { parts } = await read(csrDir, files?.urls.ko ?? "");

    expect(Object.keys(parts ?? {})).toEqual(["api", "post#desc"]);
    for (const url of Object.values(parts ?? {})) expect(reached).toContain(url.slice(1));
    expect(reached).toHaveLength(7);
  });

  test("answers null for an app with no dictionary", async () => {
    const { app } = await makeApp();

    expect(await CsrDictionaryFiles.of(app, i18n)).toBeNull();
  });

  test("leaves the texts out of a bundle built under its define, and in one built without it", async () => {
    const { app, cwdPath } = await makeApp(dictSource);
    await writeText(
      path.join(cwdPath, "lib/usePage.ts"),
      [
        'import { getAllDictionary } from "./dict" with { type: "macro" };',
        "const dictionary =",
        '  process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && process.env.AKAN_CSR_DICTIONARY !== "files" ? getAllDictionary() : {};',
        "console.info(JSON.stringify(dictionary));",
        "",
      ].join("\n"),
    );
    const options = CsrBundle.options(BuildTarget.production(app));
    const bundle = async (define: Record<string, string>) => {
      const result = await Bun.build({ ...options, define, entrypoints: [path.join(cwdPath, "lib/usePage.ts")] });
      if (!result.success) throw new Error(result.logs.map((log) => log.message).join("\n"));
      return await result.outputs[0].text();
    };

    expect(await bundle(options.define)).toContain("Only English");
    expect(await bundle({ ...options.define, ...CsrDictionaryFiles.define })).not.toContain("Only English");
  });
});
