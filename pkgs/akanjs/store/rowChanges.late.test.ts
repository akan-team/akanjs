import { expect, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { BaseObject } from "akanjs/constant";
import { RowChanges } from "./rowChanges";

const rowOf = (title: string, updatedAt: number) =>
  ({ id: "a", title, updatedAt: new Date(updatedAt) }) as unknown as BaseObject;

test("a late answer to one's own write does not undo the later one told of before it", () => {
  const list = new DataList([rowOf("as it was left", 1)]);
  const mark = RowChanges.mark();
  RowChanges.saved("item", [rowOf("later", 20)], false);
  RowChanges.saved("item", [rowOf("earlier", 10)], true);
  expect(RowChanges.patched("item", list, mark).map((row) => (row as unknown as { title: string }).title)).toEqual([
    "later",
  ]);
});
