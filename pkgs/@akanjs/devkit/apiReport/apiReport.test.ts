import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { ApiNameUse } from "./apiNameUse";
import { ApiReport } from "./apiReport";
import { ApiReportDiff } from "./apiReportDiff";
import { ApiReportPolicy } from "./apiReportPolicy";
import { ChangesetBump } from "./changesetBump";

const makeTempRoot = tempDirs("akan-api-report-");

const fixture: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "demo",
    exports: {
      ".": { types: "./index.ts", import: "./index.ts" },
      "./package.json": "./package.json",
      "./sub": "./sub/index.ts",
      "./styles.css": "./styles.css",
      "./parts/*": "./parts/*",
    },
  }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      target: "ESNext",
      lib: ["ESNext"],
      types: [],
      module: "esnext",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
    },
  }),
  "node_modules/thirdparty/package.json": JSON.stringify({ name: "thirdparty", types: "./index.d.ts" }),
  "node_modules/thirdparty/index.d.ts": "export declare class Clock { now(): number; }\n",
  "index.ts": `import { makeHidden } from "./hidden";
import { endpoint } from "./mixin";
export { Clock as Timer } from "thirdparty";
export * from "./store";
export * as tools from "./tools";
const local = 1;
export { local as renamed };
/** @deprecated use \`next\` */
export const legacy = (value: string) => value.length;
export function pick(value: string): string;
export function pick(value: number): number;
export function pick(value: string | number) {
  return value;
}
export type Mode = "b" | "a" | "c";
export interface Shape {
  mode: Mode;
}
export const made = makeHidden();
export class Endpoint extends endpoint({ ping: (id: string) => id.length }) {}
`,
  "store.ts": `import type { Options } from "./options";
export class Store {
  #secret = 1;
  private hidden = 2;
  protected guarded = 3;
  private constructor(readonly name: string) {}
  static make(name: string) {
    return new Store(name);
  }
  configure(options: Options) {
    return options;
  }
  private helper() {
    return this.#secret + this.hidden;
  }
}
`,
  "options.ts": "export interface Options {\n  retries: number;\n}\n",
  "hidden.ts": `interface Options {
  verbose: boolean;
}
interface Inner {
  depth: number;
  options: Options;
}
export interface Hidden {
  label: string;
  inner: Inner;
}
export const makeHidden = (): Hidden => ({ label: "", inner: { depth: 0, options: { verbose: false } } });
`,
  "mixin.ts": `export const endpoint = <Api extends Record<string, (...args: never[]) => unknown>>(api: Api) =>
  class {
    api = api;
  };
`,
  "tools.ts": `import type { Options } from "./options";
export const version = "1";
export interface Tool {
  options: Options;
}
`,
  "sub/index.ts": "export const answer = 42 as const;\n",
};

const writeFixture = async (overrides: Record<string, string> = {}) => {
  const root = await makeTempRoot();
  for (const [file, content] of Object.entries({ ...fixture, ...overrides }))
    await writeText(path.join(root, file), content);
  return root;
};

//? Each generate runs the TypeScript declaration emit, which took up to 5.5 s on a CI runner under coverage.
setDefaultTimeout(90_000);

const generate = async (overrides: Record<string, string> = {}) =>
  await ApiReport.generate(await writeFixture(overrides));

let unchanged: ReturnType<typeof generate> | null = null;
/** The report of the fixture as it stands, made once for the tests that compare with it. */
const generated = async () => await (unchanged ??= generate());

describe("ApiReport", () => {
  test("reads named TS entry points and lists wildcards apart", () => {
    const { entries, wildcards } = ApiReport.entriesOf(JSON.parse(fixture["package.json"] ?? "{}"), "/pkg");
    expect(entries.map(({ specifier, reportName, file }) => ({ specifier, reportName, file }))).toEqual([
      { specifier: "demo", reportName: "demo.api.md", file: path.resolve("/pkg/index.ts") },
      { specifier: "demo/sub", reportName: "demo.sub.api.md", file: path.resolve("/pkg/sub/index.ts") },
    ]);
    expect(wildcards).toEqual(["./parts/*"]);
  });

  test("renders each export, then what the exports name that no entry exports", async () => {
    const files = await generated();
    expect([...files.keys()]).toEqual(["demo.api.md", "demo.sub.api.md", "demo.wildcards.api.md"]);
    expect(files.get("demo.api.md")).toBe(`# \`demo\`

Generated from the declaration emit by \`bun run api:report\`. Do not edit it by hand.

\`\`\`ts
export declare class Endpoint extends Endpoint_base {
}

export type Mode = "a" | "b" | "c";

export interface Shape {
    mode: Mode;
}

export declare class Store {
    readonly name: string;
    protected guarded: number;
    private constructor();
    static make(name: string): Store;
    configure(options: Options): Options;
}

export { Clock as Timer } from "thirdparty";

/** @deprecated */
export declare const legacy: (value: string) => number;

export declare const made: import("./hidden").Hidden;

export declare function pick(value: string): string;
export declare function pick(value: number): number;

export declare const renamed = 1;

export declare namespace tools {
    interface Tool {
        options: Options;
    }
    const version = "1";
}
\`\`\`

${ApiReport.referencedHeading}

The declarations above name these, and no entry point exports them.

\`\`\`ts
declare const Endpoint_base: {
    new (): {
        api: {
            ping: (id: string) => number;
        };
    };
};

interface Hidden {
    label: string;
    inner: Inner;
}

interface Inner {
    depth: number;
    options: Options;
}

// hidden
interface Options {
    verbose: boolean;
}

// options
interface Options {
    retries: number;
}
\`\`\`
`);
    expect(files.get("demo.sub.api.md")).toContain("export declare const answer: 42;");
    expect(files.get("demo.wildcards.api.md")).toContain("- `./parts/*`");
  });

  test("shows a change to a mixin's fields as a break of its emitted base", async () => {
    const before = await generated();
    const after = await generate({
      "index.ts": (fixture["index.ts"] ?? "").replace("ping: (id: string)", "pong: (id: string)"),
    });
    expect(ApiReportDiff.breaks(before, after).map(({ name, kind }) => `${kind} ${name}`)).toEqual([
      "changed Endpoint_base (referenced)",
    ]);
  });

  test("shows a change to a type only an export's type names", async () => {
    const before = await generated();
    const after = await generate({
      "hidden.ts": (fixture["hidden.ts"] ?? "").replace("depth: number", "depth: string"),
    });
    expect(ApiReportDiff.breaks(before, after).map(({ name, kind }) => `${kind} ${name}`)).toEqual([
      "changed Inner (referenced)",
    ]);
  });

  test("compares a referenced type the same change exports with its old block", async () => {
    const hidden = fixture["hidden.ts"] ?? "";
    const exportingInner = (from: "index.ts" | "sub/index.ts", source: string) => ({
      [from]: `export type { Inner } from "${from === "index.ts" ? "." : ".."}/hidden";\n${fixture[from] ?? ""}`,
      "hidden.ts": source.replace("interface Inner", "export interface Inner"),
    });
    const before = await generated();
    expect(ApiReportDiff.breaks(before, await generate(exportingInner("index.ts", hidden)))).toEqual([]);
    expect(
      ApiReportDiff.breaks(
        before,
        await generate(exportingInner("index.ts", hidden.replace("depth: number", "depth: string"))),
      ),
    ).toEqual([
      {
        report: "demo.api.md",
        name: "Inner (referenced)",
        kind: "changed",
        before: "interface Inner {\n    depth: number;\n    options: Options;\n}",
        after: "export interface Inner {\n    depth: string;\n    options: Options;\n}",
      },
    ]);
    expect(ApiReportDiff.breaks(before, await generate(exportingInner("sub/index.ts", hidden)))).toEqual([]);
    expect(
      ApiReportDiff.breaks(
        before,
        await generate(exportingInner("sub/index.ts", hidden.replace("depth: number", "depth: string"))),
      ).map(({ report, name, kind }) => `${kind} ${name} (${report})`),
    ).toEqual(["changed Inner (referenced) (demo.api.md)"]);
  });

  test("compares a referenced type that a second one of its name moves to a module key", async () => {
    const hidden = fixture["hidden.ts"] ?? "";
    const withOtherInner = (source: string) => ({
      "index.ts": `import { makeExtra } from "./extra";\n${fixture["index.ts"] ?? ""}export const extra = makeExtra();\n`,
      "extra.ts": `interface Inner {
  size: number;
}
export interface Extra {
  inner: Inner;
}
export const makeExtra = (): Extra => ({ inner: { size: 0 } });
`,
      "hidden.ts": source,
    });
    const before = await generated();
    expect(ApiReportDiff.breaks(before, await generate(withOtherInner(hidden)))).toEqual([]);
    expect(
      ApiReportDiff.breaks(
        before,
        await generate(withOtherInner(hidden.replace("depth: number", "depth: string"))),
      ).map(({ name, kind }) => `${kind} ${name}`),
    ).toEqual(["changed Inner (referenced)"]);
  });

  test("shows a removed wildcard subpath as a break, and not an added one", async () => {
    const before = await generated();
    const after = await generate({
      "package.json": (fixture["package.json"] ?? "").replace('"./parts/*":"./parts/*"', '"./more/*":"./more/*"'),
    });
    expect(after.get("demo.wildcards.api.md")).toContain("- `./more/*`");
    expect(ApiReportDiff.breaks(before, after)).toEqual([
      { report: "demo.wildcards.api.md", name: "./parts/*", kind: "removed", before: "- `./parts/*`" },
    ]);
  });

  test("marks a tagged member of a class, an interface, an object type and an enum on a line of its own", async () => {
    const files = await generate({
      "sub/index.ts": `export interface Policy {
  /** @deprecated use \`timeout\` */
  cache?: boolean;
  timeout?: number;
  nested: {
    /** @internal */
    "old-name": string;
  };
}
export class Log {
  /** @deprecated call \`info\` */
  log(message: string) {
    return message;
  }
  info(message: string) {
    return message;
  }
  /** @deprecated */
  static log(message: string) {
    return message;
  }
}
export enum Level {
  /** @deprecated */
  Log,
  Info,
}
`,
    });
    const report = files.get("demo.sub.api.md") ?? "";
    expect(report).toContain(`export declare class Log {
    /** @deprecated */
    log(message: string): string;
    info(message: string): string;
    /** @deprecated */
    static log(message: string): string;
}`);
    expect(report).toContain(`export interface Policy {
    /** @deprecated */
    cache?: boolean;
    timeout?: number;
    nested: {
        /** @internal */
        "old-name": string;
    };
}`);
    expect(report).toContain(`export declare enum Level {
    /** @deprecated */
    Log = 0,
    Info = 1
}`);
    expect(report).not.toContain("__apiTags");
  });

  test("gives the same text on a second run", async () => {
    expect(await generate()).toEqual(await generated());
  });
});

describe("ApiReportDiff", () => {
  const reportOf = (blocks: string[], referenced: string[] = []) =>
    `# \`demo\`\n\n\`\`\`ts\n${blocks.join("\n\n")}\n\`\`\`\n${
      referenced.length ? `\n${ApiReport.referencedHeading}\n\n\`\`\`ts\n${referenced.join("\n\n")}\n\`\`\`\n` : ""
    }`;

  test("keys each block by its export name, and a referenced one apart", () => {
    const blocks = ApiReportDiff.blocksOf(
      reportOf(
        [
          "/** @deprecated */\nexport declare const legacy: number;",
          'export { Clock as Timer } from "thirdparty";',
          'export * as tools from "thirdparty";',
          "export declare function pick(value: string): string;\nexport declare function pick(value: number): number;",
          "export declare abstract class Base {\n}",
          "export default function main(): void;",
        ],
        ["declare const Base_base: {\n};", "// a\ninterface Options {\n}", "// b\ninterface Options {\n}"],
      ),
    );
    expect([...blocks.keys()]).toEqual([
      "legacy",
      "Timer",
      "tools",
      "pick",
      "Base",
      "default",
      "Base_base (referenced)",
      "Options (referenced, a)",
      "Options (referenced, b)",
    ]);
  });

  test("names the files that drifted", () => {
    const committed = new Map([
      ["a.api.md", "1"],
      ["b.api.md", "2"],
      ["gone.api.md", "3"],
    ]);
    const generated = new Map([
      ["a.api.md", "1"],
      ["b.api.md", "changed"],
      ["new.api.md", "4"],
    ]);
    expect(ApiReportDiff.drift(committed, generated)).toEqual({
      changed: ["b.api.md"],
      added: ["new.api.md"],
      removed: ["gone.api.md"],
    });
    expect(ApiReportDiff.hasDrift(ApiReportDiff.drift(committed, committed))).toBe(false);
  });

  test("reports a removed or changed export with both texts, not an added one or a new tag", () => {
    const before = new Map([
      [
        "demo.api.md",
        reportOf(
          ["export declare const a: number;", "export declare const b: number;", "export declare const d: number;"],
          ["declare const Gone_base: {\n};", "interface Kept {\n    x: string;\n}"],
        ),
      ],
      ["demo.old.api.md", reportOf(["export type Old = string;"])],
    ]);
    const after = new Map([
      [
        "demo.api.md",
        reportOf(
          [
            "export declare const a: string;",
            "export declare const c: number;",
            "/** @deprecated */\nexport declare const d: number;",
          ],
          ["interface Kept {\n    x: number;\n}"],
        ),
      ],
    ]);
    expect(ApiReportDiff.breaks(before, after)).toEqual([
      {
        report: "demo.api.md",
        name: "a",
        kind: "changed",
        before: "export declare const a: number;",
        after: "export declare const a: string;",
      },
      { report: "demo.api.md", name: "b", kind: "removed", before: "export declare const b: number;" },
      {
        report: "demo.api.md",
        name: "Kept (referenced)",
        kind: "changed",
        before: "interface Kept {\n    x: string;\n}",
        after: "interface Kept {\n    x: number;\n}",
      },
      { report: "demo.old.api.md", name: "Old", kind: "removed", before: "export type Old = string;" },
    ]);
  });
  test("reads a member's new or dropped tag as no change", () => {
    const untagged = new Map([["demo.api.md", reportOf(["export interface Policy {\n    cache?: boolean;\n}"])]]);
    const tagged = new Map([
      ["demo.api.md", reportOf(["export interface Policy {\n    /** @deprecated */\n    cache?: boolean;\n}"])],
    ]);
    expect(ApiReportDiff.breaks(untagged, tagged)).toEqual([]);
    expect(ApiReportDiff.breaks(tagged, untagged)).toEqual([]);
  });

  test("reads a union or an object type whose members only moved as the same declaration", () => {
    const recipe = (first: string, second: string, sizes: string) =>
      reportOf([
        `export declare const recipe: (variants?: Omit<({\n    size?: ${sizes} | undefined;\n    ${first}\n    ${second}\n} & {\n    class?: string;\n}), "class">) => string;`,
      ]);
    const before = new Map([["demo.api.md", recipe("variant?: boolean;", "outline?: boolean;", '"lg" | "sm"')]]);
    const moved = new Map([["demo.api.md", recipe("outline?: boolean;", "variant?: boolean;", '"sm" | "lg"')]]);
    const retyped = new Map([["demo.api.md", recipe("outline?: boolean;", "variant?: string;", '"sm" | "lg"')]]);
    expect(ApiReportDiff.breaks(before, moved)).toEqual([]);
    expect(ApiReportDiff.breaks(before, retyped).map(({ name, kind }) => `${kind} ${name}`)).toEqual([
      "changed recipe",
    ]);
  });

  test("compares a block that fails to parse as text, since parser recovery can drop what differs", () => {
    const broken = (member: string) =>
      new Map([["demo.api.md", reportOf([`export type T = {\n    a: 1;\n    @@@ ${member}\n};`])]]);
    expect(ApiReportDiff.breaks(broken("b: 2;"), broken("c: 2;")).map(({ name, kind }) => `${kind} ${name}`)).toEqual([
      "changed T",
    ]);
  });

  test("still reads reordered overloads as a change, since their order picks the signature", () => {
    const overloads = (first: string, second: string) =>
      new Map([["demo.api.md", reportOf([`export declare const on: {\n    ${first}\n    ${second}\n};`])]]);
    const before = overloads("(value: string): string;", "(value: number): number;");
    const after = overloads("(value: number): number;", "(value: string): string;");
    expect(ApiReportDiff.breaks(before, after).map(({ name, kind }) => `${kind} ${name}`)).toEqual(["changed on"]);
  });
});

describe("ChangesetBump", () => {
  test("reads one package's bump from the frontmatter, quoted or not", () => {
    const changeset = `---\n"@akanjs/cli": patch\n'akanjs': minor\n@akanjs/devkit: major\n---\n\nUpgrade note.\n`;
    expect(ChangesetBump.of(changeset, "akanjs")).toBe("minor");
    expect(ChangesetBump.of(changeset, "@akanjs/cli")).toBe("patch");
    expect(ChangesetBump.of(changeset, "@akanjs/devkit")).toBe("major");
    expect(ChangesetBump.of(changeset, "@akanjs/language")).toBeNull();
    expect(ChangesetBump.of("no frontmatter", "akanjs")).toBeNull();
  });

  test("reads past a byte-order mark and a trailing comment", () => {
    expect(ChangesetBump.of(`﻿---\nakanjs: minor\n---\n`, "akanjs")).toBe("minor");
    expect(ChangesetBump.of(`---\n"akanjs": minor # drops Err.legacy\n---\n`, "akanjs")).toBe("minor");
    expect(ChangesetBump.of(`---\r\n"akanjs": major\r\n---\r\n`, "akanjs")).toBe("major");
  });

  test("reads the bump between two release versions, and none from a prerelease or a step back", () => {
    expect(ChangesetBump.between("3.5.0", "4.0.0")).toBe("major");
    expect(ChangesetBump.between("3.5.2", "3.6.0")).toBe("minor");
    expect(ChangesetBump.between("3.5.0", "3.5.1")).toBe("patch");
    expect(ChangesetBump.between("3.9.0", "3.10.0")).toBe("minor");
    expect(ChangesetBump.between("3.5.0", "3.5.0")).toBeNull();
    expect(ChangesetBump.between("3.5.0", "3.4.9")).toBeNull();
    expect(ChangesetBump.between("4.0.0", "3.9.9")).toBeNull();
    expect(ChangesetBump.between("3.5.0", "4.0.0-rc.1")).toBeNull();
    expect(ChangesetBump.between("3.5.0-rc.1", "3.6.0")).toBeNull();
    expect(ChangesetBump.between("", "4.0.0")).toBeNull();
  });

  test("ranks a bump against a floor", () => {
    expect(ChangesetBump.atLeast("major", "minor")).toBe(true);
    expect(ChangesetBump.atLeast("minor", "minor")).toBe(true);
    expect(ChangesetBump.atLeast("patch", "minor")).toBe(false);
    expect(ChangesetBump.atLeast(null, "minor")).toBe(false);
  });
});

describe("ApiReportPolicy", () => {
  const reportOf = (...blocks: string[]) => `# \`demo\`\n\n\`\`\`ts\n${blocks.join("\n\n")}\n\`\`\`\n`;
  const git = (root: string, ...args: string[]) => {
    const result = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=Akan Test",
        "-c",
        "user.email=test@akanjs.com",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  };
  const changeset = (bump: string) => `---\n"akanjs": ${bump}\n---\n\nNote.\n`;
  const makeRepo = async (baseReports: Record<string, string>, baseFiles: Record<string, string> = {}) => {
    const root = await makeTempRoot();
    git(root, "init", "-q", "-b", "main");
    for (const [file, content] of Object.entries({ ".changeset/README.md": "changesets\n", ...baseFiles }))
      await writeText(path.join(root, file), content);
    for (const [file, content] of Object.entries(baseReports))
      await writeText(path.join(root, "api-report/demo", file), content);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "base");
    git(root, "checkout", "-q", "-b", "feature");
    return { root, policy: new ApiReportPolicy(root, path.join("api-report", "demo"), "akanjs") };
  };

  test("finds no break when the base had no reports", async () => {
    const { root, policy } = await makeRepo({});
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    expect(await policy.check("main")).toEqual({
      breaks: [],
      bumped: false,
      compatible: null,
      breaking: null,
      released: null,
    });
  });

  test("compares with the merge base, not the base branch's tip", async () => {
    const { root, policy } = await makeRepo({ "demo.api.md": reportOf("export declare const a: number;") });
    git(root, "checkout", "-q", "main");
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const z: number;"));
    git(root, "commit", "-q", "-am", "main moves on");
    git(root, "checkout", "-q", "feature");
    expect(await policy.check("main")).toEqual({
      breaks: [],
      bumped: false,
      compatible: null,
      breaking: null,
      released: null,
    });
  });

  test("asks for a minor changeset added on the branch, committed or not", async () => {
    const { root, policy } = await makeRepo(
      { "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;") },
      { ".changeset/older.md": changeset("major") },
    );
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    expect(await policy.check("main")).toMatchObject({ breaks: [{ name: "b", kind: "removed" }], bumped: false });
    await writeText(path.join(root, ".changeset/patch.md"), changeset("patch"));
    expect((await policy.check("main"))?.bumped).toBe(false);
    await writeText(path.join(root, ".changeset/untracked.md"), changeset("minor"));
    expect((await policy.check("main"))?.bumped).toBe(true);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "drop b");
    expect((await policy.check("main"))?.bumped).toBe(true);
    await rm(path.join(root, ".changeset/untracked.md"));
    expect((await policy.check("main"))?.bumped).toBe(false);
  });

  test("counts a changeset added in place of a similar one from the base", async () => {
    const note = "Every app's client declaration names the Err type instead of spelling out its class.\n".repeat(4);
    const { root, policy } = await makeRepo(
      { "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;") },
      { ".changeset/older.md": `---\n"akanjs": patch\n---\n\n${note}` },
    );
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    await rm(path.join(root, ".changeset/older.md"));
    await writeText(path.join(root, ".changeset/newer.md"), `---\n"akanjs": minor\n---\n\n${note}`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "drop b");
    expect((await policy.check("main"))?.bumped).toBe(true);
  });

  test("takes a patch that says why a changed declaration is compatible, and never for a removed export", async () => {
    const { root, policy } = await makeRepo({
      "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;"),
    });
    const report = path.join(root, "api-report/demo/demo.api.md");
    const note = path.join(root, ".changeset/widen-a.md");
    await writeText(report, reportOf("export declare const a: number | string;", "export declare const b: number;"));
    await writeText(note, changeset("patch"));
    expect(await policy.check("main")).toMatchObject({ breaks: [{ name: "a", kind: "changed" }], compatible: null });
    await writeText(note, `${changeset("patch")}\nAPI-compatible:\n`);
    expect((await policy.check("main"))?.compatible).toBeNull();
    await writeText(note, `${changeset("patch")}\nAPI-compatible: \`a\` only accepts more.\n`);
    expect(await policy.check("main")).toMatchObject({ bumped: false, compatible: "`a` only accepts more." });
    await writeText(note, `---\n"@akanjs/cli": patch\n---\n\nAPI-compatible: another package.\n`);
    expect((await policy.check("main"))?.compatible).toBeNull();

    await writeText(note, `${changeset("patch")}\nAPI-compatible: nobody used \`b\`.\n`);
    await writeText(report, reportOf("export declare const a: number | string;"));
    expect((await policy.check("main"))?.compatible).toBeNull();
  });

  test("lets a name the base marked internal change, not go, and names a new export nothing explains", async () => {
    const inner = (type: string) => `/** @internal */\nexport declare const inner: ${type};`;
    const { root, policy } = await makeRepo({ "demo.api.md": reportOf(inner("string")) });
    const report = path.join(root, "api-report/demo/demo.api.md");
    const use = new ApiNameUse("akanjs");
    use.addPage("`shown`");
    await writeText(
      report,
      reportOf(inner("number"), "export declare const shown: 1;", "export declare const stray: 1;"),
    );
    expect((await policy.check("main"))?.breaks).toEqual([]);
    expect((await policy.unexplainedSince("main", use))?.map(({ name }) => name)).toEqual(["stray"]);
    expect(await policy.unexplainedSince("nowhere", use)).toBeNull();
    await writeText(report, reportOf("export declare const shown: 1;"));
    expect((await policy.check("main"))?.breaks.map(({ name, kind }) => [name, kind])).toEqual([["inner", "removed"]]);
  });

  test("takes a patch that says how to upgrade past a removed export or a changed declaration", async () => {
    const { root, policy } = await makeRepo({
      "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;"),
    });
    const note = path.join(root, ".changeset/drop-b.md");
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: string;"));
    await writeText(note, `${changeset("patch")}\nAPI-breaking:\n`);
    expect(await policy.check("main")).toMatchObject({ bumped: false, compatible: null, breaking: null });
    await writeText(note, `${changeset("patch")}\nAPI-breaking: write \`a\` as a string and drop \`b\`.\n`);
    expect(await policy.check("main")).toMatchObject({
      breaks: [
        { name: "a", kind: "changed" },
        { name: "b", kind: "removed" },
      ],
      bumped: false,
      compatible: null,
      breaking: "write `a` as a string and drop `b`.",
    });
    await writeText(note, `---\n"@akanjs/cli": patch\n---\n\nAPI-breaking: another package.\n`);
    expect((await policy.check("main"))?.breaking).toBeNull();
  });

  const manifest = (version: string) => `${JSON.stringify({ name: "akanjs", version }, null, 2)}\n`;
  const changelog = (...versions: string[]) =>
    `# akanjs\n\n${versions.map((version) => `## ${version}\n\n### Minor Changes\n\n- abc1234: Note.\n`).join("\n")}`;
  const makeReleaseRepo = async () => {
    const { root, policy } = await makeRepo(
      { "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;") },
      {
        ".changeset/drop-b.md": changeset("minor"),
        "pkgs/akanjs/package.json": manifest("3.5.0"),
        "pkgs/akanjs/CHANGELOG.md": changelog("3.5.0"),
      },
    );
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    await writeText(path.join(root, ".changeset/late-fix.md"), changeset("minor"));
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "a late fix that drops b");
    const consume = async (version: string, entries: string[]) => {
      await rm(path.join(root, ".changeset/drop-b.md"), { force: true });
      await rm(path.join(root, ".changeset/late-fix.md"), { force: true });
      await writeText(path.join(root, "pkgs/akanjs/package.json"), manifest(version));
      await writeText(path.join(root, "pkgs/akanjs/CHANGELOG.md"), changelog(...entries));
    };
    return { root, policy, consume };
  };

  test("takes a release that consumed the changesets: the version moves a minor or a major and has its changelog entry", async () => {
    const { root, policy, consume } = await makeReleaseRepo();
    expect(await policy.check("main")).toMatchObject({ bumped: true, released: null });

    await consume("3.6.0", ["3.6.0", "3.5.0"]);
    expect(await policy.check("main")).toMatchObject({
      breaks: [{ name: "b", kind: "removed" }],
      bumped: false,
      released: "3.6.0",
    });
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "release: 3.6.0");
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: "3.6.0" });

    await consume("4.0.0", ["4.0.0", "3.5.0"]);
    expect((await policy.check("main"))?.released).toBe("4.0.0");
  });

  test("does not take a patch release, a version without its changelog entry, or a prerelease for one", async () => {
    const { policy, consume } = await makeReleaseRepo();

    await consume("3.5.1", ["3.5.1", "3.5.0"]);
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
    await consume("3.6.0", ["3.5.0"]);
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
    await consume("3.6.0-rc.1", ["3.6.0-rc.1", "3.5.0"]);
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
    await consume("3.4.0", ["3.4.0"]);
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
  });

  test("takes a patch release only when its own entry keeps the compatible line and no export is removed", async () => {
    const line = "  API-compatible: `a` only accepts more.\n";
    const { root, policy } = await makeRepo(
      { "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;") },
      { "pkgs/akanjs/package.json": manifest("3.5.0"), "pkgs/akanjs/CHANGELOG.md": changelog("3.5.0") },
    );
    const report = path.join(root, "api-report/demo/demo.api.md");
    const log = path.join(root, "pkgs/akanjs/CHANGELOG.md");
    await writeText(report, reportOf("export declare const a: number | string;", "export declare const b: number;"));
    await writeText(path.join(root, "pkgs/akanjs/package.json"), manifest("3.5.1"));
    await writeText(log, `${changelog("3.5.1", "3.5.0")}\n${line}`);
    expect((await policy.check("main"))?.released).toBeNull();
    await writeText(log, changelog("3.5.1", "3.5.0").replace("Note.\n", `Note.\n\n${line}`));
    expect((await policy.check("main"))?.released).toBe("3.5.1");
    await writeText(report, reportOf("export declare const a: number | string;"));
    expect((await policy.check("main"))?.released).toBeNull();
  });

  test("takes a patch release whose own entry keeps the breaking line, removed exports and all", async () => {
    const line = "  API-breaking: drop `b`.\n";
    const { root, policy } = await makeRepo(
      { "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;") },
      { "pkgs/akanjs/package.json": manifest("4.0.0"), "pkgs/akanjs/CHANGELOG.md": changelog("4.0.0") },
    );
    const log = path.join(root, "pkgs/akanjs/CHANGELOG.md");
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    await writeText(path.join(root, "pkgs/akanjs/package.json"), manifest("4.0.1"));
    await writeText(log, `${changelog("4.0.1", "4.0.0")}\n${line}`);
    expect((await policy.check("main"))?.released).toBeNull();
    await writeText(log, changelog("4.0.1", "4.0.0").replace("Note.\n", `Note.\n\n${line}`));
    expect(await policy.check("main")).toMatchObject({ breaks: [{ name: "b", kind: "removed" }], released: "4.0.1" });
  });

  test("reads no release where the base or the branch has no manifest of the package", async () => {
    const { root, policy } = await makeRepo({
      "demo.api.md": reportOf("export declare const a: number;", "export declare const b: number;"),
    });
    await writeText(path.join(root, "api-report/demo/demo.api.md"), reportOf("export declare const a: number;"));
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
    await writeText(path.join(root, "pkgs/akanjs/package.json"), manifest("4.0.0"));
    await writeText(path.join(root, "pkgs/akanjs/CHANGELOG.md"), changelog("4.0.0"));
    expect(await policy.check("main")).toMatchObject({ bumped: false, released: null });
  });

  test("answers null for a ref that names no commit", async () => {
    const { policy } = await makeRepo({});
    expect(await policy.check("origin/missing")).toBeNull();
  });
});
