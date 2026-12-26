import { describe, expect, test } from "bun:test";
import { WorkspaceSourceFiles } from "@akanjs/devkit/quality/workspaceSourceFiles";
import { HealthScan } from "./HealthScan";

const placesIn = async (tree: Record<string, string>) =>
  (await new HealthScan(WorkspaceSourceFiles.ofTree("/nowhere", new Map(Object.entries(tree)))).places()).map(
    ({ kind, file, line, what }) => `${kind} ${file}:${line} ${what}`,
  );

describe("HealthScan", () => {
  test("counts a cast the compiler does not check, once each, and leaves the checked ones", async () => {
    const source = `export const a = (value: unknown) => value as string;
export const b = a as unknown as number;
export const c = (a as unknown) as number;
export const d = a as any;
export const e = <never>a;
export const f = [1].at(0)!;
export const g = a !== b;
export const h = "as any";
export const i = ["a"] as const;
`;
    expect(await placesIn({ "pkgs/one/a.ts": source })).toEqual([
      "casts pkgs/one/a.ts:2 as unknown as",
      "casts pkgs/one/a.ts:3 as unknown as",
      "casts pkgs/one/a.ts:4 as any",
      "casts pkgs/one/a.ts:5 as never",
      "casts pkgs/one/a.ts:6 !",
    ]);
  });

  test("counts no cast in a test, whose fakes are casts on purpose, and none in what is no source of the repository", async () => {
    const source = "export const a = 1 as any;\n";
    expect(
      await placesIn({ "pkgs/one/a.test.ts": source, "pkgs/one/__fixtures__/a.ts": source, "pkgs/one/a.d.ts": source }),
    ).toEqual([]);
  });

  test("counts a suppression in a comment and not one that a string or a template quotes", async () => {
    const source = `// eslint-disable-next-line eslint/no-console -- a tool
export const a = "// eslint-disable-next-line eslint/no-console";
export const b = \`
// @ts-ignore
\`;
export const c = <p>{/* eslint-disable-line react/no-danger -- ours */}</p>;
// @ts-expect-error the vendor's types lag behind
export const d: number = "";
`;
    expect(await placesIn({ "libs/one/ui/A.tsx": source })).toEqual([
      "suppressions libs/one/ui/A.tsx:1 eslint-disable-next-line",
      "suppressions libs/one/ui/A.tsx:6 eslint-disable-line",
      "suppressions libs/one/ui/A.tsx:7 @ts-expect-error",
    ]);
  });

  test("takes an expected type error in a test for the assertion it is", async () => {
    const source = "// @ts-expect-error a number\nconst a: string = 1;\n// @ts-ignore\nconst b: string = 1;\n";
    expect(await placesIn({ "pkgs/one/a.test.ts": source })).toEqual(["suppressions pkgs/one/a.test.ts:3 @ts-ignore"]);
  });

  test("counts a test nobody runs, and not one that runs where it can", async () => {
    const source = `test.skip("a", () => {});
describe.concurrent.skip("b", () => {});
it.todo("c");
xit("d", () => {});
const postgres = process.env.URL ? test : test.skip;
test.skipIf(process.platform === "win32")("e", () => {});
describe.if(process.platform === "darwin")("f", () => {});
reader.skip(3);
`;
    expect(await placesIn({ "pkgs/one/a.test.ts": source })).toEqual([
      "skips pkgs/one/a.test.ts:1 test.skip",
      "skips pkgs/one/a.test.ts:2 describe.concurrent.skip",
      "skips pkgs/one/a.test.ts:3 it.todo",
      "skips pkgs/one/a.test.ts:4 xit",
      "skips pkgs/one/a.test.ts:5 test.skip",
    ]);
  });

  test("counts a wait in a test that goes on when it was in vain, and not one that says so", async () => {
    const source = `const until = async (done: () => boolean) => {
  for (let tries = 0; tries < 9 && !done(); tries++) await Bun.sleep(5);
};
const drawn = async () => {
  const end = Date.now() + 100;
  while (Date.now() < end && !isDrawn()) await act(async () => { await sleep(5); });
  await press("Tab");
};
const loud = async () => {
  for (let tries = 0; !isDrawn() && tries < 9; tries++) await Bun.sleep(5);
  if (!isDrawn()) throw new Error("nothing was drawn");
};
const asked = async () => {
  for (let tries = 0; !isDrawn() && tries < 9; tries++) await Bun.sleep(5);
  return isDrawn();
};
const claimed = async () => {
  for (let tries = 0; !isDrawn() && tries < 9; tries++) await Bun.sleep(5);
  expect(isDrawn()).toBe(true);
};
for (let idx = 0; idx < 9; idx++) await Bun.sleep(5);
`;
    expect(await placesIn({ "pkgs/one/a.test.ts": source, "pkgs/one/a.ts": source })).toEqual([
      "waits pkgs/one/a.test.ts:2 goes on whether or not this came: tries < 9 && !done()",
      "waits pkgs/one/a.test.ts:6 goes on whether or not this came: Date.now() < end && !isDrawn()",
    ]);
  });

  test("counts a claim on the time something took, held in a name or not, and no claim on another number", async () => {
    const source = `test("a", async () => {
  const startedAt = performance.now();
  await work();
  expect(performance.now() - startedAt).toBeLessThan(500);
  const took = Date.now() - before;
  expect(took).not.toBeGreaterThanOrEqual(limitMs * 2);
  expect(turns).toBeLessThan(5);
  expect(record.at).toBeLessThan(Date.now());
  expect(took).toBe(3);
});
test("b", () => {
  const took = steps.length - 1;
  expect(took).toBeLessThan(4);
});
`;
    expect(await placesIn({ "pkgs/one/a.test.ts": source, "pkgs/one/a.bench.ts": source })).toEqual([
      "clocks pkgs/one/a.test.ts:4 performance.now() - startedAt toBeLessThan 500",
      "clocks pkgs/one/a.test.ts:6 took toBeGreaterThanOrEqual limitMs * 2",
    ]);
  });

  test("counts each import on a circle, through an alias and a barrel too", async () => {
    expect(
      await placesIn({
        "pkgs/akanjs/base/index.ts": 'export * from "./a";\n',
        "pkgs/akanjs/base/a.ts": 'import { b } from "../common/b";\n',
        "pkgs/akanjs/common/b.ts": 'import "./leaf";\nimport { a } from "akanjs/base";\n',
        "pkgs/akanjs/common/leaf.ts": "export {};\n",
        "pkgs/akanjs/common/outside.ts": 'import { b } from "./b";\n',
      }),
    ).toEqual([
      'cycles pkgs/akanjs/base/a.ts:1 "../common/b" leads back to this file',
      'cycles pkgs/akanjs/base/index.ts:1 "./a" leads back to this file',
      'cycles pkgs/akanjs/common/b.ts:2 "akanjs/base" leads back to this file',
    ]);
  });

  test("leaves out the imports that load nothing, or load it later, and a way between two circles", async () => {
    expect(
      await placesIn({
        "libs/one/a.ts": 'import type { B } from "./b";\nimport { type C } from "./b";\n',
        "libs/one/b.ts": 'import "./a";\nexport const load = () => import("./c");\n',
        "libs/one/c.ts": 'import "./b";\n',
      }),
    ).toEqual([]);
    const between = {
      "libs/one/a.ts": 'import "./b";\n',
      "libs/one/b.ts": 'import "./a";\nimport "./way";\n',
      "libs/one/way.ts": 'import "./c";\n',
      "libs/one/c.ts": 'import "./d";\n',
      "libs/one/d.ts": 'import "./c";\n',
    };
    expect((await placesIn(between)).filter((place) => place.includes("way"))).toEqual([]);
    expect(await placesIn(between)).toHaveLength(4);
  });
});
