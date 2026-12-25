import "../../test/registerDom";
import { beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { focusablesIn } from "../focusables";
import {
  allByRole,
  byRole,
  itemFixtureOf,
  l,
  mountSuspense,
  nameOf,
  pressKey,
  setTestEnv,
  waitFor,
} from "../testHelpers.fixture";

let Model: {
  EditWrapper: typeof import("./EditWrapper").default;
  NewWrapper: typeof import("./NewWrapper_Client").NewWrapper_Client;
  Remove: typeof import("./Remove").default;
  RemoveWrapper: typeof import("./RemoveWrapper").default;
  ViewWrapper: typeof import("./ViewWrapper").default;
};
let calls: Record<string, ReturnType<typeof mock>>;
let makeStore: () => void;
let st: typeof import("akanjs/store").st;

const slice = { refName: "keyTestItem", sliceName: "keyTestItem", argLength: 1 };
const modelId = "aaaaaaaaaaaaaaaaaaaaaa01";

beforeAll(async () => {
  setTestEnv("wrapperkeystest");
  const { Full, storeMaker } = await itemFixtureOf("keyTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  calls = { keyTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })) };
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["keyTestItem", ["latest"]]]) },
  } as never);
  makeStore = storeMaker({ root: "wrapperKeysRoot", calls });
  ({ st } = await import("akanjs/store"));
  Model = {
    EditWrapper: (await import("./EditWrapper")).default,
    NewWrapper: (await import("./NewWrapper_Client")).NewWrapper_Client,
    Remove: (await import("./Remove")).default,
    RemoveWrapper: (await import("./RemoveWrapper")).default,
    ViewWrapper: (await import("./ViewWrapper")).default,
  };
});
beforeEach(() => makeStore());

const stopsOf = async (node: ReactNode) => {
  const { container, unmount } = await mountSuspense(node);
  const stops = focusablesIn(container).map((el) => `${el.getAttribute("role") ?? el.tagName} ${nameOf(el)}`);
  const boxes = focusablesIn(container).filter((el) => el.classList.contains("contents"));
  unmount();
  expect(boxes).toEqual([]);
  return stops;
};
const stored = (key: string) => (st.get() as unknown as Record<string, unknown>)[key];

test("Tab stops once at whatever opens a record, unless it holds a control of its own", async () => {
  const { EditWrapper, NewWrapper, Remove, RemoveWrapper, ViewWrapper } = Model;
  const own = <button type="button">Own</button>;
  const record = { slice, modelId };
  const cases: { draw: () => ReactNode; stops: string[] }[] = [
    {
      draw: () => (
        <ViewWrapper {...record}>
          <p>Ada</p>
        </ViewWrapper>
      ),
      stops: ["button Ada"],
    },
    { draw: () => <ViewWrapper {...record}>{own}</ViewWrapper>, stops: ["BUTTON Own"] },
    {
      draw: () => (
        <EditWrapper {...record} className="contents">
          Edit
        </EditWrapper>
      ),
      stops: ["button Edit"],
    },
    {
      draw: () => (
        <EditWrapper {...record} disabled>
          Edit
        </EditWrapper>
      ),
      stops: [],
    },
    {
      draw: () => (
        <NewWrapper slice={slice}>
          <i>New</i>
        </NewWrapper>
      ),
      stops: ["button New"],
    },
    { draw: () => <Remove {...record} />, stops: ["button base.remove"] },
    { draw: () => <Remove {...record} trigger="Delete" />, stops: ["button Delete"] },
    { draw: () => <Remove {...record} trigger={own} />, stops: ["BUTTON Own"] },
    { draw: () => <Remove {...record}>Delete</Remove>, stops: ["button Delete"] },
    {
      draw: () => (
        <RemoveWrapper {...record} name="Ada">
          Delete
        </RemoveWrapper>
      ),
      stops: ["button Delete"],
    },
  ];
  for (const { draw, stops } of cases) expect(await stopsOf(draw())).toEqual(stops);
});

test("a key opens a card's detail and the form for a new record, which stays the place to come back to", async () => {
  const { NewWrapper, ViewWrapper } = Model;
  const { unmount } = await mountSuspense(
    <>
      <ViewWrapper slice={slice} modelId={modelId}>
        <p>Ada</p>
      </ViewWrapper>
      <NewWrapper slice={slice} partial={{}}>
        New
      </NewWrapper>
    </>,
  );
  pressKey(byRole("button", "Ada"), "Enter");
  await waitFor(() => calls.keyTestItem.mock.calls.length > 0);
  expect(calls.keyTestItem).toHaveBeenCalledWith(modelId);
  await act(async () => st.set({ keyTestItemModal: null } as never));

  const opener = byRole("button", "New");
  pressKey(opener, " ");
  await waitFor(() => stored("keyTestItemModal") === "edit");
  expect(opener.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(opener);
  unmount();
});

test("the field a name is retyped in is named", async () => {
  const { unmount } = await mountSuspense(<Model.Remove slice={slice} modelId={modelId} name="Ada" typeNameToRemove />);
  pressKey(byRole("button", "base.remove"), "Enter");
  await waitFor(() => allByRole("textbox").length > 0);
  byRole("textbox", "base.nameOfModel");
  unmount();
});
