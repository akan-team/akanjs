import { expect, test } from "bun:test";
import { act } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  counts,
  drawnOn,
  forgetCalls,
  holdRead,
  idOf,
  jwtOf,
  lab,
  listOf,
  open,
  PageOf,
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

test.each<[string, () => void, string[]]>([
  ["go once somebody else signed in", () => lab.client.setAuth({ jwt: jwtOf("joon") }), []],
  ["go once they signed out", () => lab.client.resetAuth(), []],
  ["stay for the same person's next token", () => lab.client.setAuth({ jwt: jwtOf("mina", { iat: 9 }) }), ["One"]],
  ["stay for the same person's next session", () => lab.client.setAuth({ jwt: jwtOf("mina", { sid: "2" }) }), ["One"]],
  ["stay for the same person's new role", () => lab.client.setAuth({ jwt: jwtOf("mina", { roles: ["a"] }) }), ["One"]],
])("the ticks under a drawer with another page of the same query %s", async (_, move, expected) => {
  lab.client.setAuth({ jwt: jwtOf("mina") });
  const list = <div key="list">{listOf("a", "p1", { limit: 1 })}</div>;
  const inDrawer = <aside key="drawer">{listOf("a", "p1", { limit: 1, page: 2 })}</aside>;
  const { show, on } = await open([["a", "current", [list]]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await show([["a", "current", [list, inDrawer]]]);
  await act(async () => move());
  await show([["a", "current", [list]]]);
  expect(on("a")).toEqual(["One"]);
  expect([...(slice.get().keptItemSelection as { title: string }[])].map(({ title }) => title)).toEqual(expected);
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

test.each([
  ["a page pushed over it", true],
  ["a drawer over it", false],
])("a page of two lists of one query shows again the one it showed, after %s", async (_, isPushed) => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const lists = [
    <div key="first">{listOf("a", "p1", { limit: 1 })}</div>,
    <div key="last">{listOf("a", "p1", { limit: 1, page: 3 })}</div>,
  ];
  const { show, on } = await open([["a", "current", lists]]);
  expect(on("a")).toEqual(["Three", "Three"]);
  const over = listOf(isPushed ? "b" : "a", "p2");
  await show(
    isPushed
      ? [
          ["a", "hidden", lists],
          ["b", "current", over],
        ]
      : [["a", "current", [...lists, <aside key="drawer">{over}</aside>]]],
  );
  await show([["a", "current", lists]]);
  expect(on("a")).toEqual(["Three", "Three"]);
});

test("what is ticked under a drawer stays ticked, though a page with a list of its own was pushed over both", async () => {
  const list = <div key="list">{listOf("a", "p1")}</div>;
  const inDrawer = <aside key="drawer">{listOf("a", "p2")}</aside>;
  const { show } = await open([["a", "current", [list]]]);
  const { slice } = lab;
  await act(async () => void slice.do.selectKeptItem([...(slice.get().keptItemList as object[])]));
  await show([["a", "current", [list, inDrawer]]]);
  await show([
    ["a", "hidden", [list, inDrawer]],
    ["b", "current", listOf("b", "p3")],
  ]);
  await show([["a", "current", [list, inDrawer]]]);
  await show([["a", "current", [list]]]);
  expect([...(slice.get().keptItemSelection as { title: string }[])].map(({ title }) => title)).toEqual([
    "One",
    "Shared",
  ]);
});

test("a list has its own rows again once a drawer over it is closed, though a page was pushed over both", async () => {
  lab.db.p1 = rowsOf("One", "Two");
  const list = <div key="list">{listOf("a", "p1", { limit: 1 })}</div>;
  const inDrawer = <aside key="drawer">{listOf("a", "p1", { limit: 1, page: 2 })}</aside>;
  const { show, on } = await open([["a", "current", [list]]]);
  await show([["a", "current", [list, inDrawer]]]);
  await show([
    ["a", "hidden", [list, inDrawer]],
    ["b", "current", null],
  ]);
  await show([["a", "current", [list, inDrawer]]]);
  await show([["a", "current", [list]]]);
  expect(on("a")).toEqual(["One"]);
});

test("a page whose drawer was closed behind another draws none of its rows for somebody else who signed in", async () => {
  const list = <div key="list">{listOf("a", "p1")}</div>;
  const inDrawer = <aside key="drawer">{listOf("a", "p2")}</aside>;
  const { show, on } = await open([["a", "current", [list]]]);
  await show([["a", "current", [list, inDrawer]]]);
  const b = listOf("b", "p3");
  await show([
    ["a", "hidden", [list, inDrawer]],
    ["b", "current", b],
  ]);
  await show([
    ["a", "hidden", [list]],
    ["b", "current", b],
  ]);
  await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
  lab.drawn = [];
  const land = holdRead();
  await show([["a", "current", [list]]]);
  expect([on("a"), drawnOn("a")]).toEqual([["reading"], []]);
  await land();
  expect(on("a")).toEqual(["One", "Shared"]);
});

test("a page of two lists shows the one it showed at once, each time the page over it slides away", async () => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const lists = [
    <div key="first">{listOf("a", "p1", { limit: 1 })}</div>,
    <div key="last">{listOf("a", "p1", { limit: 1, page: 3 })}</div>,
  ];
  const { show, on } = await open([["a", "current", lists]]);
  const b = listOf("b", "p2");
  const seen: string[][] = [];
  for (const _ of ["once", "again"]) {
    await show([
      ["a", "hidden", lists],
      ["b", "current", b],
    ]);
    await show([
      ["a", "current", lists],
      ["b", "prev", b],
    ]);
    seen.push(on("a"));
    await show([["a", "current", lists]]);
    seen.push(on("a"));
  }
  expect(seen).toEqual(Array(4).fill(["Three", "Three"]));
});

test.each(["a page pushed over them", "a drawer over them"])(
  "of two lists drawn from one init, the one that stays keeps the page the reader turned to after %s",
  async (what) => {
    lab.db.p1 = rowsOf("One", "Two", "Three");
    const list = listOf("a", "p1", { limit: 1 });
    const [wide, narrow] = [<div key="wide">{list}</div>, <div key="narrow">{list}</div>];
    const { show, on } = await open([["a", "current", [wide, narrow]]]);
    await show(
      what === "a drawer over them"
        ? [["a", "current", [wide, narrow, <aside key="drawer">{listOf("a", "p2")}</aside>]]]
        : [
            ["a", "hidden", [wide, narrow]],
            ["b", "current", listOf("b", "p2")],
          ],
    );
    await show([["a", "current", [wide, narrow]]]);
    await act(async () => void lab.slice.do.setPageOfKeptItem(3));
    expect(on("a")).toEqual(["Three", "Three"]);
    await show([["a", "current", [narrow]]]);
    expect(on("a")).toEqual(["Three"]);
  },
);

test("a page of two lists that is back and left again at once takes nothing from the page in front, nor from itself", async () => {
  lab.db.p1 = rowsOf("One", "Two", "Three");
  const lists = [
    <div key="first">{listOf("a", "p1", { limit: 1 })}</div>,
    <div key="last">{listOf("a", "p1", { limit: 1, page: 3 })}</div>,
  ];
  const b = listOf("b", "p2");
  const container = document.createElement("div");
  const root = createRoot(container);
  const pages = (inFront: "a" | "b") => (
    <>
      <PageOf pageKey="a" activity={inFront === "a" ? "current" : "prev"}>
        {lists}
      </PageOf>
      <PageOf pageKey="b" activity={inFront === "b" ? "current" : "prev"}>
        {b}
      </PageOf>
    </>
  );
  const show = (...inFront: ("a" | "b")[]) =>
    act(async () => {
      for (const page of inFront) flushSync(() => root.render(pages(page)));
      await Bun.sleep(1);
    });
  const on = (id: string) => [...container.querySelectorAll(`#${id} p`)].map((row) => row.textContent);
  await show("a");
  await show("b");
  await show("a", "b");
  const between = on("b");
  await show("a");
  const back = on("a");
  await act(async () => root.unmount());
  expect([between, back]).toEqual([
    ["Two", "Shared"],
    ["Three", "Three"],
  ]);
});
