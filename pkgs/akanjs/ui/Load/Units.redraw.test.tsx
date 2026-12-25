import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { DataList } from "akanjs/base";
import type { ServerInit } from "akanjs/fetch";
import { act, type ReactNode } from "react";
import { itemFixtureOf, l, mount, setTestEnv } from "../testHelpers.fixture";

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
    expect(await changed(container, (list) => list.set({ ...itemOf("b2"), title: "new" }).save())).toEqual([
      ["new"],
      ["a1", "new", "c3"],
    ]);
    unmount();
  });

  test("a row a store changed in place is drawn once the list is committed", async () => {
    const { container, unmount } = mount(list((item) => <Row item={item} />));
    const [, shown] = await changed(container, (list) => {
      const row = list.pickAt(1);
      row.title = "changed";
      return list.set(row).save();
    });
    expect(shown).toEqual(["a1", "changed", "c3"]);
    unmount();
  });

  test("a renderItem that reads the index gets the row's place after rows above it", async () => {
    const { container, unmount } = mount(list((item, idx) => <Row item={item} idx={idx} />, true));
    expect(rowsOf(container)).toEqual(["0:c3", "1:b2", "2:a1"]);
    const [, shown] = await changed(container, ({ values }) => new DataList([...values, itemOf("d4")]));
    expect(shown).toEqual(["0:d4", "1:c3", "2:b2", "3:a1"]);
    unmount();
  });
});
