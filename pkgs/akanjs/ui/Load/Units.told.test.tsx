import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act } from "react";
import { itemFixtureOf, mountSuspense, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
type Init = ServerInit<"toldItem", Item>;

let Units: typeof import("./Units").default;
let makeStore: () => void;
let storeDo: Record<string, (...args: unknown[]) => Promise<void>>;
const countOf: Record<string, number> = { a: 3, b: 1, none: 0 };
const rowOf = (shop: string, at: number) => ({ id: `${shop.length}${at}`.padStart(24, "0"), title: `${shop} ${at}` });

beforeAll(async () => {
  setTestEnv("toldtest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("toldItem");
  const { registerClientRuntime } = await import("akanjs/client");
  const { st } = await import("akanjs/store");
  storeDo = st.do as unknown as typeof storeDo;
  const l = Object.assign(
    (key: string, param: Record<string, unknown> = {}) => [key, ...Object.values(param)].join(" "),
    { _: (key: string) => key },
  );
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["toldItem", ["latest"]]]), filterQueryMap: new Map([["toldItem", {}]]) },
  } as never);
  makeStore = storeMaker({
    root: "toldRoot",
    calls: {
      sortValueMap: Object.assign(mock(), { get: () => undefined }),
      toldItemList: mock(async (shop: string, skip: number) =>
        skip < countOf[shop] ? [new Light(rowOf(shop, skip))] : [],
      ),
      toldItemInsight: mock(async (shop: string) => new Insight({ count: countOf[shop] })),
    },
    sliceArgs: [{ type: "param", name: "shop", refName: "String" }],
  });
  ({ default: Units } = await import("./Units"));
});
beforeEach(() => {
  globalThis.__AKAN_SLICE_CLAIMS__?.holders.clear();
  makeStore();
});
let close = () => undefined as void;
afterEach(() => close());

const init = {
  refName: "toldItem",
  sliceName: "toldItem",
  argLength: 1,
  toldItemObjList: [rowOf("a", 0)],
  toldItemObjInsight: { count: countOf.a },
  pageOfToldItem: 1,
  lastPageOfToldItem: 3,
  limitOfToldItem: 1,
  hasMoreOfToldItem: true,
  queryArgsOfToldItem: ["a"],
  sortOfToldItem: "latest",
  toldItemInitAt: new Date(),
} as Init;

test("what a turned page, a sort or another query left in a list is said, and a list drawn or read again is not", async () => {
  ({ unmount: close } = await mountSuspense(
    <Units<"toldItem", Item> init={init} renderItem={(item) => <p>{item.title}</p>} />,
  ));
  const saidAfter = async (move?: () => Promise<void>) => {
    const region = document.querySelector("output");
    if (region) region.textContent = "";
    await act(async () => {
      await move?.();
      await Bun.sleep(80);
    });
    return document.querySelector("output")?.textContent ?? "";
  };
  expect(await saidAfter()).toBe("");
  expect(await saidAfter(() => storeDo.setPageOfToldItem(2))).toBe("base.listFound 3, base.pageOf 2 3");
  expect(await saidAfter(() => storeDo.refreshToldItem({ invalidate: true }))).toBe("");
  expect(await saidAfter(() => storeDo.setSortOfToldItem("oldest"))).toBe("base.listFound 3, base.pageOf 1 3");
  expect(await saidAfter(() => storeDo.setQueryArgsOfToldItem("b"))).toBe("base.listFound 1");
  expect(await saidAfter(() => storeDo.setQueryArgsOfToldItem("none"))).toBe("base.listFound 0");
});
