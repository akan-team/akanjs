import { expect, test } from "bun:test";
import { act } from "react";
import {
  counts,
  forgetCalls,
  holdRead,
  idOf,
  jwtOf,
  lab,
  listOf,
  open,
  rowsOf,
  setUpKeptUnits,
} from "./keptUnits.fixture";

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

test.each([
  ["before it is closed", true],
  ["while the list under it is read again", false],
])("what was ticked under a drawer is not ticked again for somebody else who signs in %s", async (_, isBefore) => {
  Object.assign(lab.db, { p1: rowsOf("One", "Two"), p2: rowsOf("Four") });
  const list = <div key="list">{listOf("a", "p1")}</div>;
  const inDrawer = <aside key="drawer">{listOf("a", "p2")}</aside>;
  const { show } = await open([["a", "current", [list]]]);
  const { slice } = lab;
  const signIn = () => act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await show([["a", "current", [list, inDrawer]]]);
  if (isBefore) await signIn();
  const land = holdRead();
  await show([["a", "current", [list]]]);
  if (!isBefore) await signIn();
  await land();
  expect([...(slice.get().keptItemSelection as object[])]).toEqual([]);
});

test("nor under a second drawer, whose rows were read for the one who signed in", async () => {
  Object.assign(lab.db, { p1: rowsOf("One", "Two"), p2: rowsOf("Four"), p3: rowsOf("Five") });
  const list = <div key="list">{listOf("a", "p1")}</div>;
  const drawerOf = (project: "p2" | "p3") => <aside key={project}>{listOf("a", project)}</aside>;
  const { show } = await open([["a", "current", [list]]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await show([["a", "current", [list, drawerOf("p2")]]]);
  await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
  await show([["a", "current", [list, drawerOf("p3")]]]);
  await show([["a", "current", [list]]]);
  expect([...(slice.get().keptItemSelection as object[])]).toEqual([]);
});

test("a ticked row that changed while a drawer was open is ticked again as it is now", async () => {
  Object.assign(lab.db, { p1: rowsOf("One"), p2: rowsOf("Four") });
  const list = <div key="list">{listOf("a", "p1")}</div>;
  const { show } = await open([["a", "current", [list]]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await show([["a", "current", [list, <aside key="drawer">{listOf("a", "p2")}</aside>]]]);
  lab.db.p1 = [{ id: idOf("One"), title: "One, changed" }];
  await show([["a", "current", [list]]]);
  expect([...(slice.get().keptItemSelection as { title: string }[])].map(({ title }) => title)).toEqual([
    "One, changed",
  ]);
});

test("a page that moves on within its list to what the page behind it shows is followed", async () => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const at = (key: string, page: number) => listOf(key, "p1", { limit: 1, page });
  const [behind, first, second] = [at("a", 1), at("b", 1), at("b", 2)];
  const { show, on } = await open([["a", "current", behind]]);
  await show([
    ["a", "prev", behind],
    ["b", "current", second],
  ]);
  expect(on("b")).toEqual(["Two"]);
  await show([
    ["a", "prev", behind],
    ["b", "current", first],
  ]);
  expect(on("b")).toEqual(["One"]);
});
