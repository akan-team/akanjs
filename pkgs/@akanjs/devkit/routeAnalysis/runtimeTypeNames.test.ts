import { beforeAll, describe, expect, test } from "bun:test";
import type { RuntimeNameTable } from "./runtimeNameTable";
import { runtimeFixtureTables } from "./runtimeTable.fixture";
import { RuntimeUse } from "./runtimeUse";

let demo: RuntimeNameTable;

beforeAll(async () => {
  ({ demo } = await runtimeFixtureTables());
});

const memo = ["apps/demo/memo store"];
const memoAndNote = ["apps/demo/memo store", "apps/demo/note store"];

const analyze = (text: string, fileName: string) => {
  const verdict = RuntimeUse.analyze({ fileName, text }, demo);
  return verdict.resolvable
    ? verdict.owners.map(({ scope, module, needs }) => `${scope}/${module} ${needs}`)
    : `${verdict.reason}: ${verdict.text}`;
};

const pageOf = (text: string) => analyze(`import { st } from "@apps/demo/client";\n${text}\n`, "apps/demo/ui/Card.tsx");

const storeOf = (body: string, lead = "") =>
  analyze(
    `import { store } from "akanjs/store";\nimport type { RootStore } from "../st";\nimport { sig } from "../useClient";\n${lead}\nexport class MemoStore extends store(sig.memo, () => ({ draft: "" })) {\n${body}\n}\n`,
    "apps/demo/lib/memo/memo.store.ts",
  );

describe("RuntimeUse.analyze, a patch handed to a store's own `set` by name", () => {
  test("is no updater where its type or its value is an object, so the page keeps its split", () => {
    expect([
      storeOf("  merge(patch: { draft: string }) {\n    this.set(patch);\n  }"),
      storeOf(
        "  merge(patch: Partial<MemoState>) {\n    this.set(patch);\n  }",
        'import type { MemoState } from "./state";',
      ),
      storeOf("  merge(patch: Patch) {\n    this.set(patch);\n  }", "interface Patch {\n  draft?: string;\n}"),
      storeOf("  merge({ patch }: { patch: { draft: string } }) {\n    this.set(patch);\n  }"),
      storeOf(
        "  merge({ id, ...patch }: Input) {\n    this.set(patch);\n    return id;\n  }",
        'import type { Input } from "./input";',
      ),
      storeOf(
        "  merge(input: Input) {\n    const { id, ...patch } = input;\n    this.set(patch);\n    return id;\n  }",
        'import type { Input } from "./input";',
      ),
      storeOf('  reset() {\n    const patch = { draft: "" };\n    this.set(patch);\n  }'),
      storeOf("  reset(ready: boolean) {\n    this.set(ready ? empty : {});\n  }", 'const empty = { draft: "" };'),
    ]).toEqual([memo, memo, memo, memo, memo, memo, memo, memo]);
  });

  test("stays unread where it may be an updater reading the state, and says what to write", () => {
    expect([
      storeOf("  merge(patch: Patch) {\n    this.set(patch);\n  }", 'import type { Patch } from "./patch";'),
      storeOf("  merge(patch: object) {\n    this.set(patch);\n  }"),
      storeOf(
        "  merge(patch: Patch) {\n    this.set(patch);\n  }",
        "type Patch = { draft: string } | ((state: object) => void);",
      ),
      storeOf("  merge(patch: Patch) {\n    this.set(patch);\n  }", "interface Patch {\n  (state: object): void;\n}"),
      storeOf("  merge<Partial>(patch: Partial) {\n    this.set(patch);\n  }"),
    ]).toEqual(Array.from({ length: 5 }, () => "computed-access: patch"));
    const verdict = RuntimeUse.analyze(
      {
        fileName: "apps/demo/lib/memo/memo.store.ts",
        text: 'import { store } from "akanjs/store";\nexport class MemoStore extends store("memo" as const, () => ({ draft: "" })) {\n  merge(patch: object) {\n    this.set(patch);\n  }\n}\n',
      },
      demo,
    );
    expect(verdict).toMatchObject({
      line: 4,
      message: expect.stringContaining("spread it (`this.set({ ...patch })`)"),
    });
  });
});

describe("RuntimeUse.analyze, keys an object's type or value names", () => {
  test("reads the keys of a patch written through every store", () => {
    expect([
      pageOf("export const a = (patch: { pinned: boolean }) => st.set(patch);"),
      pageOf('export const a = (patch: Pick<All, "pinned" | "draft">) => st.set({ ...patch });'),
      pageOf(
        "type Both = { draft: string } & { pinned: boolean };\nexport const a = (patch: Partial<Both>) => st.set(patch);",
      ),
      pageOf('const empty = { draft: "", pinned: false };\nexport const a = () => st.set({ ...empty });'),
      storeOf("  pin(patch: { pinned: boolean }) {\n    (this as unknown as RootStore).set(patch);\n  }"),
    ]).toEqual([["apps/demo/note store"], memoAndNote, memoAndNote, memoAndNote, memoAndNote]);
  });

  test("keeps the whole runtime for a patch whose type names no keys", () => {
    expect([
      pageOf("export const a = (patch: { [key: string]: unknown }) => st.set(patch);"),
      pageOf(
        'import type { Patch } from "./patch";\nexport const a = (patch: Partial<Patch>) => st.set({ ...patch });',
      ),
      pageOf("interface Patch extends Other {\n  draft: string;\n}\nexport const a = (patch: Patch) => st.set(patch);"),
    ]).toEqual(Array.from({ length: 3 }, () => "computed-access: patch"));
  });

  test("reads a computed key typed as the names it may be", () => {
    expect([
      pageOf('export const a = (key: "draft" | "pinned") => st.use[key]();'),
      pageOf('type Key = "draft" | "pinned";\nexport const A = ({ field }: { field: Key }) => st.use[field]();'),
      pageOf(
        'const keys = ["draft", "pinned"] as const;\nexport const a = (key: (typeof keys)[number]) => st.get()[key];',
      ),
      pageOf('export const a = <K extends "draft">(key: K) => st.use[key]();'),
      pageOf("export const a = (key: keyof { draft: string }) => st.use[key]();"),
      pageOf(
        'export const a = () => {\n  for (const key of ["draft", "pinned"] as const) st.set({ [key]: null });\n};',
      ),
      storeOf('  run(name: "setPinned") {\n    (this as unknown as RootStore)[name](true);\n  }'),
    ]).toEqual([memoAndNote, memoAndNote, memoAndNote, memo, memo, memoAndNote, memoAndNote]);
  });

  test("keeps the whole runtime for a computed key typed as any text", () => {
    expect([
      pageOf("export const a = (key: string) => st.use[key]();"),
      pageOf('import type { Key } from "./key";\nexport const a = (key: Key) => st.use[key]();'),
      pageOf("export const a = (keys: string[]) => {\n  for (const key of keys) st.set({ [key]: null });\n};"),
    ]).toEqual(["computed-access: st.use[key]", "computed-access: st.use[key]", "computed-access: [key]: null"]);
  });
});
