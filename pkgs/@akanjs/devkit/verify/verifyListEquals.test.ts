import { describe, expect, test } from "bun:test";
import { WorkspaceSourceFiles } from "../quality/workspaceSourceFiles";
import { VerifyListEquals } from "./verifyListEquals";

const moduleOf = (name: string) => {
  const cls = name.charAt(0).toUpperCase() + name.slice(1);
  return {
    [`apps/shop/lib/${name}/${name}.constant.ts`]: `export class ${cls}Input extends via((field) => ({ tags: field([String]) })) {}
export class ${cls}Object extends via(${cls}Input, () => ({})) {}
`,
    [`apps/shop/lib/${name}/${name}.document.ts`]: `export class ${cls}Filter extends from(cnst.${cls}, (filter) => ({
  query: { untagged: filter().arg("tag", String).query((tag, q) => ({ tags: q.ne(tag) })) },
  sort: {},
})) {}
`,
  };
};
const sources = WorkspaceSourceFiles.ofTree(
  "/workspace",
  new Map(Object.entries({ ...moduleOf("order"), ...moduleOf("bill") })),
);
const found = async (...files: string[]) =>
  (await VerifyListEquals.found("/workspace", "apps/shop", files, sources)).map(
    ({ step, file, line, severity, code }) => `${step} ${file}:${line} ${severity} ${code}`,
  );

describe("VerifyListEquals", () => {
  const named = "lint apps/shop/lib/order/order.document.ts:2 warning akan.query.list-equal";

  test("names the filters of a changed file, and those over a model whose fields changed", async () => {
    expect(await found("apps/shop/lib/order/order.document.ts")).toEqual([named]);
    expect(await found("apps/shop/lib/order/order.constant.ts")).toEqual([named]);
  });

  test("leaves the filters of other files alone", async () => {
    expect(await found()).toEqual([]);
    expect(await found("apps/shop/lib/order/order.store.ts", "apps/shop/page/_index.tsx")).toEqual([]);
  });
});
