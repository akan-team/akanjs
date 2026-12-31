import "../../test/registerDom";
import { beforeAll, expect, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { LiveSubscribePolicy } from "../../fetch/client/liveReads";
import { itemFixtureOf, l, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
type Subscribe = LiveSubscribePolicy & { onResync: () => void };

let Units: typeof import("./Units").default;
const titles = ["One", "Two"];
/** How many writes the server has made; a read's cursor is what it was then. */
let written = 0;

const rowOf = (page: number): Item => ({ id: String(page).padStart(24, "0"), title: titles[page - 1] ?? "" });
const initOf = (page: number) => {
  const init: ServerInit<"askedItem", Item> = {
    refName: "askedItem",
    sliceName: "askedItem",
    argLength: 0,
    askedItemObjList: [rowOf(page)],
    askedItemObjInsight: { count: 2 },
    pageOfAskedItem: page,
    lastPageOfAskedItem: 2,
    limitOfAskedItem: 1,
    hasMoreOfAskedItem: page < 2,
    queryArgsOfAskedItem: [],
    sortOfAskedItem: "latest",
    askedItemInitAt: new Date(),
  };
  return { ...init, liveReads: [String(written)] };
};

beforeAll(async () => {
  setTestEnv("askedtest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("askedItem");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["askedItem", ["latest"]]]), filterQueryMap: new Map([["askedItem", {}]]) },
  } as never);
  const calls = {
    sortValueMap: Object.assign(mock(), { get: () => undefined }),
    askedItemList: mock(async (skip: number) => [new Light(rowOf(skip + 1))]),
    askedItemInsight: mock(async () => new Insight({ count: 2 })),
    subscribeAskedItemLive: mock((_tell: unknown, { reads, onResync }: Subscribe) => {
      const isCurrent = (reads?.cursors() ?? []).every((cursor) => Number(cursor) === written);
      queueMicrotask(() => {
        reads?.subscribed(isCurrent);
        if (!isCurrent) onResync();
      });
      return () => undefined;
    }),
  };
  storeMaker({ root: "askedRoot", calls, live: { sort: ["latest"] } })();
  ({ default: Units } = await import("./Units"));
});

test("a row of a live list written after its page was read for a route, and before it is drawn, is shown as written", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (init: ServerInit<"askedItem", Item>) =>
    act(async () => {
      root.render(
        <Units<"askedItem", Item> init={init} pagination={false} renderItem={(item) => <p>{item.title}</p>} />,
      );
      await Bun.sleep(1);
    });
  await show(initOf(1));
  const second = initOf(2);
  titles[1] = "Two, written since";
  written += 1;
  await show(second);
  expect(container.textContent).toBe("Two, written since");
  await act(async () => root.unmount());
});
