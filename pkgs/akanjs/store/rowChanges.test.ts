import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { BaseObject } from "akanjs/constant";
import { RowChanges } from "./rowChanges";

const rowOf = (id: string, title: string, updatedAt = 0) =>
  ({ id, title, updatedAt: new Date(updatedAt) }) as unknown as BaseObject;
const listOf = (...ids: string[]) => new DataList(ids.map((id) => rowOf(id, id)));
const titlesOf = (list: DataList<BaseObject>) => list.map((row) => (row as unknown as { title: string }).title);

describe("the rows an app saved or removed", () => {
  const renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  });
  afterAll(() => {
    if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
    else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
  });
  beforeEach(() => {
    globalThis.__AKAN_ROW_CHANGES__?.rows.clear();
  });

  test("none is held until a list asks to be told", () => {
    RowChanges.mark();
    const log = globalThis.__AKAN_ROW_CHANGES__;
    if (!log) throw new Error("the module keeps no log");
    log.isKept = false;
    RowChanges.saved("item", [rowOf("a", "saved")], true);
    expect(log.rows.size).toBe(0);
    RowChanges.mark();
    RowChanges.saved("item", [rowOf("a", "saved")], true);
    expect(log.rows.get("item")?.size).toBe(1);
  });

  test("a list has what changed after its mark, in its place, and nothing of another model", () => {
    RowChanges.mark();
    RowChanges.saved("item", [rowOf("a", "before")], true);
    const mark = RowChanges.mark();
    RowChanges.saved("item", [rowOf("b", "saved"), rowOf("z", "elsewhere")], true);
    RowChanges.removed("item", "c");
    RowChanges.removed("other", "a");
    const list = listOf("a", "b", "c");
    expect(titlesOf(RowChanges.patched("item", list, mark))).toEqual(["a", "saved"]);
    expect(titlesOf(list)).toEqual(["a", "b", "c"]);
  });

  test("a list nothing changed in is the very same one", () => {
    const mark = RowChanges.mark();
    const list = listOf("a");
    RowChanges.removed("item", "z");
    expect(RowChanges.patched("item", list, mark)).toBe(list);
  });

  test("the late answer to one's own write does not undo a later one", () => {
    const mark = RowChanges.mark();
    const list = new DataList([rowOf("a", "later", 20)]);
    RowChanges.saved("item", [rowOf("a", "earlier", 10)], true);
    expect(RowChanges.patched("item", list, mark)).toBe(list);
    RowChanges.saved("item", [rowOf("a", "set by the app", 10)], false);
    expect(titlesOf(RowChanges.patched("item", list, mark))).toEqual(["set by the app"]);
  });

  test("nor does it undo the later one told of before it, or bring a removed row back", () => {
    const list = new DataList([rowOf("a", "as it was left", 1), rowOf("b", "b")]);
    const mark = RowChanges.mark();
    RowChanges.saved("item", [rowOf("a", "later", 20)], false);
    RowChanges.saved("item", [rowOf("a", "earlier", 10)], true);
    RowChanges.removed("item", "b");
    RowChanges.saved("item", [rowOf("b", "saved before", 10)], true);
    expect(titlesOf(RowChanges.patched("item", list, mark))).toEqual(["later"]);
  });

  test("a web page, which keeps none behind, holds no change", () => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    const mark = RowChanges.mark();
    RowChanges.saved("item", [rowOf("a", "saved")], true);
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    const list = listOf("a");
    expect(RowChanges.patched("item", list, mark)).toBe(list);
  });

  test("it holds the newest two hundred of a model", () => {
    const mark = RowChanges.mark();
    for (let idx = 0; idx < 201; idx += 1) RowChanges.removed("item", `row-${idx}`);
    expect(RowChanges.patched("item", listOf("row-0", "row-1", "row-200"), mark).length).toBe(1);
  });
});
