import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { dictionaryTextGroupOf } from "akanjs/client/dictionaryTextGroup";
import type { App } from "../command";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { tempDirs } from "../test/testHelpers";
import { DictionaryAssetBuilder } from "./dictionaryAssetBuilder";
import { DictionaryTextGroups } from "./dictionaryTextGroups";

const tempRoot = tempDirs("akan-devkit-dict-kinds-");
const i18n = { defaultLocale: "en", locales: ["en", "ko"] };

type Texts = Record<string, Record<string, unknown>>;
const isNode = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const textsOf = (node: Record<string, unknown>, at: string[] = []): Map<string, string> =>
  new Map(
    Object.entries(node).flatMap(([key, value]) =>
      key === "t" && typeof value === "string"
        ? [[at.join("."), value] as const]
        : isNode(value)
          ? [...textsOf(value, [...at, key])]
          : [],
    ),
  );

const wordsOf = (seed: string, count: number) =>
  Array.from({ length: count }, (_, idx) => Bun.hash(`${seed}${idx}`).toString(36).slice(0, 6)).join(" ");
const field = (name: string) => ({ t: wordsOf(name, 2), desc: { t: wordsOf(`${name}-desc`, 9) } });
const moduleOf = (name: string) => ({
  modelName: { t: name },
  modelDesc: { t: wordsOf(`${name}-model`, 6) },
  ...Object.fromEntries(Array.from({ length: 14 }, (_, idx) => [`field${idx}`, field(`${name}${idx}`)])),
  "tab.all": { t: `All ${name}` },
  "tab.all.desc": { t: wordsOf(`${name}-tab`, 5) },
  desc: field(`${name}-own-desc`),
  error: Object.fromEntries(
    Array.from({ length: 10 }, (_, idx) => [`failed${idx}`, { t: wordsOf(`${name}-error${idx}`, 8) }]),
  ),
  signal: { [`get${name}`]: { t: `Get ${name}`, desc: { t: wordsOf(`${name}-get`, 8) } } },
});
const modules = Array.from({ length: 60 }, (_, idx) => `module${idx}`);
const large: Texts = {
  base: { ok: { t: "OK" }, error: { requestFailed: { t: "Request failed" } } },
  ...Object.fromEntries(modules.map((name) => [name, moduleOf(name)])),
};

const build = async (routes: Map<string, string[]>, everyGroupAlone = false, locales = i18n) => {
  const root = await tempRoot();
  const cwdPath = path.join(root, "apps/demo");
  await mkdir(path.join(cwdPath, "lib"), { recursive: true });
  const korean = { base: { ok: { t: "확인" } }, module0: { error: { failed0: { t: "실패" } } } };
  await writeFile(
    path.join(cwdPath, "lib/dict.ts"),
    `export const getAllDictionary = () => (${JSON.stringify({ en: large, ko: korean })});`,
  );
  const app = { cwdPath, verbose: () => undefined } as unknown as App;
  const artifactDir = path.join(root, "artifact");
  const built = await new DictionaryAssetBuilder(app, artifactDir).buildAll(locales, {
    splitApi: true,
    routes,
    everyGroupAlone,
  });
  const load = async <Module>(url: string) =>
    (await import(path.join(artifactDir, url.replace("/_akan/", "")))) as Module;
  return { built, load };
};
interface FileModule {
  default: Texts;
  groups: string[];
  later?: string[];
}
const routes = new Map([
  ["/:lang", ["base", "module0", "module1"]],
  ["/:lang/described", ["base", "module0", "module0#desc", "module2"]],
  ["/:lang/refused", ["base", "module1", "module1#error"]],
  ["/:lang/every", ["base", "*"]],
  ["/:lang/unread", ["base", "*", "*#error"]],
]);

describe("DictionaryTextGroups", () => {
  test("every text is in the file the browser asks for by its key, in each locale", async () => {
    const { built, load } = await build(routes);
    for (const lang of i18n.locales) {
      const asset = built.assets[lang];
      const table = await load<{ files: string[]; default: Record<string, number> }>(
        asset?.routeParts?.table.url ?? "",
      );
      const whole = textsOf((await load<FileModule>(asset?.url ?? "")).default);
      expect(whole.size).toBeGreaterThan(modules.length * 40);
      const texts = await Promise.all(table.files.map(async (url) => textsOf((await load<FileModule>(url)).default)));
      const lost = [...whole].filter(([key, text]) => {
        const file = table.default[dictionaryTextGroupOf(key)];
        return file === undefined || texts[file]?.get(key) !== text;
      });
      expect(lost).toEqual([]);
    }
  });

  test("a route loads its labels, the errors and descriptions it shows, and no other", async () => {
    const { built, load } = await build(routes);
    const files = built.assets.en?.routeParts?.files ?? [];
    const keysOf = async (routeId: string) => {
      const loaded = await Promise.all(
        (built.routes?.[routeId] ?? []).map((idx) => load<FileModule>(files[idx]?.url ?? "")),
      );
      expect(loaded.length, routeId).toBeGreaterThan(0);
      return new Set(loaded.flatMap((module) => [...textsOf(module.default).keys()]));
    };
    const home = await keysOf("/:lang");
    expect(home).toContain("module0.field0");
    expect(home).toContain("base.error.requestFailed");
    expect(home).not.toContain("module0.field0.desc");
    expect(home).not.toContain("module0.error.failed0");
    expect(await keysOf("/:lang/described")).toContain("module0.tab.all.desc");
    expect(await keysOf("/:lang/refused")).toContain("module1.error.failed9");
    const every = await keysOf("/:lang/every");
    for (const name of modules) expect(every).toContain(`${name}.field3`);
    expect(every).not.toContain("module30.error.failed0");
    const unread = await keysOf("/:lang/unread");
    for (const name of modules) expect(unread).toContain(`${name}.error.failed0`);
    expect(unread).not.toContain("module30.field0.desc");
  });

  test("a route's files name the errors of its modules for later, in few files", async () => {
    const { built, load } = await build(routes);
    const files = built.assets.en?.routeParts?.files ?? [];
    for (const routeId of ["/:lang", "/:lang/every"]) {
      const shown = built.routes?.[routeId] ?? [];
      const loaded = await Promise.all(shown.map((idx) => load<FileModule>(files[idx]?.url ?? "")));
      const later = [...new Set(loaded.flatMap((module) => module.later ?? []))];
      const errors = (await Promise.all(later.map((url) => load<FileModule>(url)))).flatMap(({ groups }) => groups);
      const held = loaded.flatMap(({ groups }) => groups);
      expect(errors.every((group) => DictionaryTextKinds.isOf(group, "error"))).toBe(true);
      for (const name of held.filter((group) => DictionaryTextKinds.isLabels(group) && group !== "base"))
        expect([...held, ...errors], `${routeId} ${name}`).toContain(`${name}#error`);
      expect(later.length, routeId).toBeLessThanOrEqual(12);
    }
  });

  test("a page's modules' errors come later also where another route shows them among its own texts", async () => {
    const shared = ["base", "module0", "module1"];
    const { built, load } = await build(
      new Map([
        ["/:lang", shared],
        ["/:lang/drawn", [...shared, "module0#error", "module0#desc"]],
      ]),
    );
    const files = built.assets.en?.routeParts?.files ?? [];
    const loaded = await Promise.all(
      (built.routes?.["/:lang"] ?? []).map((idx) => load<FileModule>(files[idx]?.url ?? "")),
    );
    const later = [...new Set(loaded.flatMap((module) => module.later ?? []))];
    const groups = (await Promise.all(later.map((url) => load<FileModule>(url)))).flatMap((module) => module.groups);

    expect(groups.sort()).toEqual(["module0#error", "module1#error"]);
  });

  test("an app of one locale is split the same way", async () => {
    const one = await build(routes, false, { defaultLocale: "en", locales: ["en"] });
    const two = await build(routes);

    expect(Object.keys(one.built.assets)).toEqual(["en"]);
    expect(one.built.routes).toEqual(two.built.routes);
    expect(one.built.assets.en?.routeParts?.files).toEqual(two.built.assets.en?.routeParts?.files);
  });

  test("development gives each kind a file, so a saved error text changes only its own", async () => {
    const { built, load } = await build(new Map(), true);
    const files = built.assets.en?.routeParts?.files ?? [];
    const fileOf = (group: string) => load<FileModule>(files[built.groups?.[group] ?? -1]?.url ?? "");
    expect((await fileOf("module3")).groups).toEqual(["module3"]);
    expect(Object.keys((await fileOf("module3#error")).default.module3 ?? {})).toEqual(["error"]);
    expect((await fileOf("module3")).later).toEqual([files[built.groups?.["module3#error"] ?? -1]?.url ?? ""]);
  });

  test("a field named like something every object has keeps its text, and gives none to other objects", () => {
    const page = JSON.parse(
      '{"kit":{"constructor":{"t":"Builder"},"__proto__":{"t":"Origin"},"toString":{"t":"Text"}}}',
    );
    const groups = DictionaryTextGroups.of(page);
    expect(JSON.stringify(DictionaryTextGroups.assemble(groups, Object.keys(groups)))).toBe(JSON.stringify(page));
    expect([Object, {}, Object.prototype.toString].map((one) => Object.hasOwn(one, "t"))).toEqual([
      false,
      false,
      false,
    ]);
  });

  test("cutting a dictionary and putting its groups together again loses nothing", () => {
    const groups = DictionaryTextGroups.of(large);
    expect(textsOf(DictionaryTextGroups.assemble(groups, Object.keys(groups)))).toEqual(textsOf(large));
  });
});
