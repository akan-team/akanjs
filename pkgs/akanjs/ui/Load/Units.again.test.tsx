import { expect, test } from "bun:test";
import { counts, forgetCalls, lab, listOf, open, rowsOf, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();

test("a kept page of an app that is opened at another page of its list shows that one, and reads nothing for it", async () => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const at = (page: number) => listOf("tab", "p1", { limit: 1, page });
  const detail = <i>detail</i>;
  const { show, on, pagesOn } = await open([["tab", "current", at(1)]]);
  const second = at(2);
  await show([["tab", "current", second]]);
  await show([
    ["tab", "hidden", second],
    ["detail", "current", detail],
  ]);
  forgetCalls();
  const first = at(1);
  await show([
    ["tab", "pending", first],
    ["detail", "current", detail],
  ]);
  await show([
    ["tab", "current", first],
    ["detail", "prev", detail],
  ]);
  expect([on("tab"), pagesOn("tab")]).toEqual([["One"], ["[1]", "2", "3"]]);
  expect(counts()).toEqual({ lists: [], insights: 0 });
});
