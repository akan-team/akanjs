import { expect, test } from "bun:test";
import { act } from "react";
import { counts, forgetCalls, idOf, lab, listOf, open, rowsOf, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();

test("a cached page that slides in at another page of its list shows that one, and reads nothing for it", async () => {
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

test("a row ticked on an earlier page of the list and removed meanwhile is not ticked on the way back", async () => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const [a, b] = [listOf("a", "p1", { limit: 1 }), listOf("b", "p2")];
  const { show, press } = await open([["a", "current", a]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await press("a", "2");
  await show([
    ["a", "prev", a],
    ["b", "current", b],
  ]);
  await act(async () => await slice.do.removeKeptItem(idOf("One")));
  await show([["a", "current", a]]);
  expect([...(slice.get().keptItemSelection as object[])]).toEqual([]);
});

test("a row ticked on an earlier page and removed in a drawer that shows it too is not ticked again", async () => {
  Object.assign(lab.db, { p1: rowsOf("One", "Two", "Three"), p2: rowsOf("One", "Four") });
  const [list, inDrawer] = [listOf("a", "p1", { limit: 1 }), listOf("a", "p2")];
  const { show, press } = await open([["a", "current", <div key="list">{list}</div>]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await press("a", "2");
  await show([
    [
      "a",
      "current",
      <>
        <div key="list">{list}</div>
        <aside key="drawer">{inDrawer}</aside>
      </>,
    ],
  ]);
  await act(async () => await slice.do.removeKeptItem(idOf("One")));
  await show([["a", "current", <div key="list">{list}</div>]]);
  expect([...(slice.get().keptItemSelection as object[])]).toEqual([]);
});
