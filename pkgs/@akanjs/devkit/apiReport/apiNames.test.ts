import { describe, expect, test } from "bun:test";
import path from "node:path";
import { ApiNames } from "./apiNames";
import { ApiNameUse } from "./apiNameUse";

const reportOf = (exported: string[], referenced: string[] = []) =>
  [
    "# `demo`",
    "",
    "```ts",
    exported.join("\n\n"),
    "```",
    "",
    ...(referenced.length ? ["## Referenced, not exported", "", "```ts", referenced.join("\n\n"), "```", ""] : []),
  ].join("\n");

const namesOf = (exported: string[], referenced?: string[]) =>
  new ApiNames(new Map([["demo.api.md", reportOf(exported, referenced)]]));

const useOf = (page: string) => {
  const use = new ApiNameUse("demo");
  use.addPage(page);
  return use;
};

describe("ApiNameUse", () => {
  test("counts what an app imports, exports again, or reaches through a namespace or a type import", () => {
    const use = new ApiNameUse("demo");
    use.addImports(
      "apps/a/x.ts",
      [
        `import { one, type Two as Other } from "demo/sub";`,
        `import * as all from "demo";`,
        `export { three } from "demo";`,
        `import { elsewhere } from "demonstration";`,
        `const four: import("demo").Four = all.five();`,
      ].join("\n"),
    );
    expect(["one", "Two", "three", "Four", "five"].map((name) => use.of(name))).toEqual(Array(5).fill("import"));
    expect(["Other", "elsewhere"].map((name) => use.of(name))).toEqual([null, null]);
  });

  test("counts what an app takes off a lazy import", () => {
    const use = new ApiNameUse("demo");
    use.addImports("apps/a/x.ts", `const { late } = await import("demo/sub");`);
    expect(use.of("late")).toBe("import");
  });

  test("counts what a scaffold writes, and elsewhere in the tools only an import they write", () => {
    const use = new ApiNameUse("demo");
    use.addTemplates("templates/a.ts", 'export default () => `import { made } from "demo";\nother();`;', true);
    use.addTemplates(
      "transforms/b.ts",
      'import { own } from "demo";\nconst a = `import { put } from "demo/x"; run();`;',
      false,
    );
    expect(["made", "other", "put"].map((name) => use.of(name))).toEqual(["template", "template", "template"]);
    expect(["own", "run"].map((name) => use.of(name))).toEqual([null, null]);
  });

  test("counts an English word only where the page writes it as code", () => {
    const use = useOf(
      'The Position of `clamp` is <code>Repeat</code>. { name: "Region", desc: "the makeThing helper" }',
    );
    expect(["clamp", "Repeat", "Region", "makeThing"].map((name) => use.of(name))).toEqual(Array(4).fill("page"));
    expect(use.of("Position")).toBeNull();
  });
});

describe("ApiNames", () => {
  test("lists an export nothing explains, and not one a public name states", () => {
    const names = namesOf(
      [
        "export declare const open: (option: OpenOption) => Opened_base;",
        "export interface OpenOption {\n    mode: Mode;\n}",
        'export type Mode = "a" | "b";',
        "export interface Behind {\n}",
        "export declare const helper: () => HelperOption;",
        "export interface HelperOption {\n}",
        "/** @internal */\nexport declare const marked: () => void;",
      ],
      ["declare const Opened_base: Behind;"],
    );
    expect(names.unexplained(useOf("`open`")).map(({ name }) => name)).toEqual(["helper", "HelperOption"]);
  });

  test("leaves out a name the base already had, under whichever entry point", () => {
    const base = new ApiNames(new Map([["other.api.md", reportOf(["export declare const helper: () => void;"])]]));
    const names = namesOf(["export declare const helper: () => void;", "export declare const added: () => void;"]);
    expect(names.unexplained(useOf(""), base).map(({ name }) => name)).toEqual(["added"]);
  });

  test("reports a mark on a name an app author meets or an unmarked name states", () => {
    const names = namesOf([
      "export declare const open: (option: OpenOption) => void;",
      "/** @internal */\nexport interface OpenOption {\n}",
      "/** @deprecated @internal */\nexport declare const onAPage: () => void;",
      "/** @internal */\nexport declare const apart: (option: Apart) => void;",
      "/** @internal */\nexport interface Apart {\n}",
    ]);
    expect(names.conflicts(useOf("`open` and `onAPage`")).map(({ name, why }) => [name, why])).toEqual([
      ["OpenOption", "`open` states it"],
      ["onAPage", "a docs page, a guide or a README names it"],
    ]);
  });

  test("calls a block free when only marked names state it", () => {
    const names = namesOf(
      [
        "/** @internal */\nexport declare const inner: (option: InnerOption) => void;",
        "export declare const open: () => Shape;",
      ],
      ["interface InnerOption {\n}", "interface Shape {\n}"],
    );
    const keys = ["inner", "InnerOption (referenced)", "open", "Shape (referenced)", "gone"];
    expect(keys.filter((key) => names.isFree("demo.api.md", key))).toEqual(["inner", "InnerOption (referenced)"]);
  });

  test("tells two declarations of one name apart by the entry point that states them", () => {
    const names = new ApiNames(
      new Map([
        ["a.api.md", reportOf(["export declare const open: () => Shape;", "/** @internal */\nexport type Shape = 1;"])],
        ["b.api.md", reportOf(["/** @internal */\nexport type Shape = 2;"])],
        ["c.api.md", reportOf(["/** @internal */\nexport type Shape = 1;"])],
      ]),
    );
    expect(names.conflicts(useOf("")).map(({ report }) => report)).toEqual(["a.api.md", "c.api.md"]);
  });
});

const root = path.resolve(import.meta.dir, "../../../..");
let repoUse: Promise<ApiNameUse> | null = null;
const readRepo = () => (repoUse ??= ApiNameUse.read(root, "akanjs"));

test("reads a package's guides, and not the records of how it was made", async () => {
  const use = await readRepo();
  const guided = ["createPageVeto", "externalOpenAllowed", "mimeFor"];
  expect(guided.map((name) => use.of(name))).toEqual(guided.map(() => "page"));
  expect(["ScreenReader", "RscRenderer", "packUpdate"].map((name) => use.of(name))).toEqual([null, null, null]);
}, 30_000);

test("the marks in the committed reports contradict no page, app, library or scaffold", async () => {
  const reports = new Map<string, string>();
  for await (const file of new Bun.Glob("*.api.md").scan({ cwd: path.join(root, "api-report/akanjs") }))
    reports.set(file, await Bun.file(path.join(root, "api-report/akanjs", file)).text());
  const conflicts = new ApiNames(reports).conflicts(await readRepo());
  expect(conflicts.map(({ report, name, why }) => `${name} (${report}): ${why}`)).toEqual([]);
}, 30_000);
