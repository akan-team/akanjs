import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { ServerInit } from "akanjs/fetch";
import { act, Activity, type ReactNode, useState } from "react";
import { itemFixtureOf, l, mount, mountAsync, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}

let Units: typeof import("./Units").default;
let makeStore: () => void;
let slice: { get: () => { redrawItemList: DataList<Item> }; set: (state: { redrawItemList: DataList<Item> }) => void };
let drawn: string[] = [];

const itemOf = (title: string): Item => ({ id: title.padEnd(24, "0"), title });
const serverInit = (): ServerInit<"redrawItem", Item> => ({
  refName: "redrawItem",
  sliceName: "redrawItem",
  argLength: 0,
  redrawItemObjList: ["a1", "b2", "c3"].map(itemOf),
  redrawItemObjInsight: { count: 3 },
  pageOfRedrawItem: 1,
  lastPageOfRedrawItem: 1,
  limitOfRedrawItem: 0,
  hasMoreOfRedrawItem: false,
  queryArgsOfRedrawItem: [],
  sortOfRedrawItem: "latest",
  redrawItemInitAt: new Date(),
});

const Row = ({ item, idx }: { item: Item; idx?: number }) => {
  drawn.push(item.title);
  return <p>{idx === undefined ? item.title : `${idx}:${item.title}`}</p>;
};
const rowOf = (item: Item) => <Row item={item} />;
/** As a store writes `list.set(row)` with the row it already had. */
const change = (list: DataList<Item>) => {
  const row = list.pickAt(1);
  row.title = "changed";
  return list.set(row);
};
const rowsOf = (container: HTMLElement) => [...container.querySelectorAll("p")].map((row) => row.textContent);
/** What a change of the list draws, and what is on screen after it. */
const changed = async (container: HTMLElement, change: (list: DataList<Item>) => DataList<Item>) => {
  drawn = [];
  await act(async () => slice.set({ redrawItemList: change(slice.get().redrawItemList) }));
  return [drawn, rowsOf(container)];
};
const list = (renderItem: (item: Item, idx: number) => ReactNode, reverse = false) => (
  <Units<"redrawItem", Item> init={serverInit()} pagination={false} reverse={reverse} renderItem={renderItem} />
);

beforeAll(async () => {
  setTestEnv("redrawtest");
  const { storeMaker } = await itemFixtureOf("redrawItem");
  const client = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  slice = st as unknown as typeof slice;
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["redrawItem", ["latest"]]]), filterQueryMap: new Map([["redrawItem", {}]]) },
  } as never);
  makeStore = storeMaker({ root: "redrawRoot", calls: { redrawItemList: mock(async () => []) } });
  ({ default: Units } = await import("./Units"));
});
beforeEach(() => {
  makeStore();
  drawn = [];
});

describe("the rows Load.Units draws again", () => {
  test("a window that lands draws its own rows, whichever way the list runs", async () => {
    for (const reverse of [false, true]) {
      makeStore();
      const { container, unmount } = mount(list((item) => <Row item={item} />, reverse));
      const rows = ["a1", "b2", "c3", "d4", "e5"];
      expect(await changed(container, ({ values }) => new DataList([...values, itemOf("d4"), itemOf("e5")]))).toEqual([
        reverse ? ["e5", "d4"] : ["d4", "e5"],
        reverse ? rows.reverse() : rows,
      ]);
      unmount();
    }
  });

  test("a row that is replaced is drawn, and the others are not", async () => {
    const { container, unmount } = mount(list((item) => <Row item={item} />));
    const replace = (list: DataList<Item>) => new DataList(list).set({ ...itemOf("b2"), title: "new" }).save();
    expect(await changed(container, replace)).toEqual([["new"], ["a1", "new", "c3"]]);
    unmount();
  });

  test("a row a store changed in place is drawn once the list is committed, with another row or without", async () => {
    for (const others of [[], [itemOf("d4")]]) {
      makeStore();
      const { container, unmount } = mount(list((item) => <Row item={item} />));
      const [, shown] = await changed(container, (list) => {
        change(list);
        for (const other of others) list.set(other);
        return list.save();
      });
      expect(shown).toEqual(["a1", "changed", "c3", ...others.map(({ title }) => title)]);
      unmount();
    }
  });

  test("a row changed in place behind a hidden page is drawn on the way back, whatever came after it", async () => {
    let show: (mode: "visible" | "hidden") => void = () => undefined;
    const units = list(rowOf);
    const Page = () => {
      const [mode, setMode] = useState<"visible" | "hidden">("visible");
      show = setMode;
      return <Activity mode={mode}>{units}</Activity>;
    };
    const { container, unmount } = await mountAsync(<Page />);
    await act(async () => show("hidden"));
    await changed(container, (list) => change(list).save());
    await changed(container, ({ values }) => new DataList([...values, itemOf("d4")]));
    await act(async () => show("visible"));
    expect(rowsOf(container)).toEqual(["a1", "changed", "c3", "d4"]);
    unmount();
  });

  test("the page's own draw reaches every row, for what a row reads by itself, such as the language", async () => {
    let lang = "en";
    let drawPage: (count: number) => void = () => undefined;
    const init = serverInit();
    const renderItem = (item: Item) => <Row item={{ ...item, title: `${item.title} ${lang}` }} />;
    const Page = () => {
      drawPage = useState(0)[1];
      return <Units<"redrawItem", Item> init={init} pagination={false} renderItem={renderItem} />;
    };
    const { container, unmount } = mount(<Page />);
    lang = "ko";
    act(() => drawPage(1));
    expect(rowsOf(container)).toEqual(["a1 ko", "b2 ko", "c3 ko"]);
    unmount();
  });

  test("a row a minute old is drawn with the next change of the list, for a time such as `3 minutes ago`", async () => {
    const { container, unmount } = mount(list(rowOf));
    const add = (title: string) => (list: DataList<Item>) => new DataList([...list.values, itemOf(title)]);
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now + 50_000);
    try {
      expect((await changed(container, add("d4")))[0]).toEqual(["d4"]);
      clock.mockReturnValue(now + 70_000);
      expect((await changed(container, add("e5")))[0]).toEqual(["a1", "b2", "c3", "d4", "e5"]);
      expect((await changed(container, add("f6")))[0]).toEqual(["f6"]);
    } finally {
      clock.mockRestore();
    }
    unmount();
  });

  test("a renderItem that takes the index sees its new place, and that it is no longer the last", async () => {
    const { container, unmount } = mount(list((item, idx) => <Row item={item} idx={idx} />, true));
    expect(rowsOf(container)).toEqual(["0:c3", "1:b2", "2:a1"]);
    const [, shown] = await changed(container, ({ values }) => new DataList([...values, itemOf("d4")]));
    expect(shown).toEqual(["0:d4", "1:c3", "2:b2", "3:a1"]);
    unmount();
    makeStore();
    const isLast = (idx: number) => idx === slice.get().redrawItemList.length - 1;
    const page = mount(list((item, idx) => <Row item={{ ...item, title: isLast(idx) ? "last" : item.title }} />));
    const add = (title: string) => (list: DataList<Item>) => new DataList([...list.values, itemOf(title)]);
    expect((await changed(page.container, add("d4")))[1]).toEqual(["a1", "b2", "c3", "last"]);
    expect((await changed(page.container, add("e5")))[1]).toEqual(["a1", "b2", "c3", "d4", "last"]);
    page.unmount();
  });
});
