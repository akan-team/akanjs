import "../test/registerDom";
import { beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import {
  allByRole,
  byRole,
  itemFixtureOf,
  l,
  mountSuspense,
  pressKey,
  setTestEnv,
  waitFor,
} from "./testHelpers.fixture";

let RemoveWrapper: typeof import("./Model/RemoveWrapper").default;
let ViewActions: typeof import("./Data/ViewActions").default;
let Action: typeof import("./Data/Item").Action;
let makeStore: () => void;
let calls: Record<string, ReturnType<typeof mock>>;

const slice = { refName: "goneTestItem", sliceName: "goneTestItem", argLength: 1 };
const model = { id: "aaaaaaaaaaaaaaaaaaaaaa01" };

beforeAll(async () => {
  setTestEnv("gonetest");
  const { Full, storeMaker } = await itemFixtureOf("goneTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["goneTestItem", ["latest"]]]) },
  } as never);
  calls = { removeGoneTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })) };
  makeStore = storeMaker({ root: "goneTestRoot", calls });
  ({ default: RemoveWrapper } = await import("./Model/RemoveWrapper"));
  ({ default: ViewActions } = await import("./Data/ViewActions"));
  ({ Action } = await import("./Data/Item"));
});
beforeEach(() => makeStore());

const controls: [string, () => ReactNode][] = [
  [
    "Model.RemoveWrapper",
    () => (
      <RemoveWrapper slice={slice} modelId={model.id} name="Ada">
        <button type="button">base.remove</button>
      </RemoveWrapper>
    ),
  ],
  ["a row of Data.ListContainer", () => <Action action="remove" model={model} slice={slice} />],
  [
    "its opened record",
    () => <ViewActions model={model} slice={slice} actions={["remove"]} onEdit={() => undefined} />,
  ],
];
test.each(controls)("a record removed by %s is said to be gone", async (_name, control) => {
  const { unmount } = await mountSuspense(control());
  const region = document.querySelector("output");
  if (region) region.textContent = "";
  pressKey(byRole("button", "base.remove"), "Enter");
  await waitFor(() => allByRole("dialog").length > 0);
  await act(async () => pressKey(byRole("button", "base.ok"), "Enter"));
  expect(calls.removeGoneTestItem).toHaveBeenCalledTimes(1);
  await waitFor(() => document.querySelector("output")?.textContent === "base.removeSuccess");
  unmount();
});
