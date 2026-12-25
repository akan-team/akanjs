import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "loadEditTestItem";
const slice = { refName, sliceName: refName, argLength: 1 };
const itemId = "6ad7bb63f23a4492fe89855b";

const savedItem = {
  refName,
  loadEditTestItemObj: { id: itemId, title: "saved", updatedAt: new Date("2026-10-24T00:00:00.000Z") },
  loadEditTestItemViewAt: new Date("2026-10-24T00:00:00.000Z"),
};

interface FormState {
  loadEditTestItemForm: { id: string | null; title: string };
  loadEditTestItemModal: string | null;
}

let Edit: typeof import("./Edit").default;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let unmount: (() => unknown) | null = null;

beforeAll(async () => {
  setTestEnv("loadedittest");
  const { Full, storeMaker } = await itemFixtureOf(refName);
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
  } as never);
  const reread = mock(async () => new Full().set(savedItem.loadEditTestItemObj as never));
  makeStore = storeMaker({ root: "loadEditRoot", calls: { [refName]: reread } });
  ({ st } = await import("akanjs/store"));
  ({ default: Edit } = await import("./Edit"));
});
beforeEach(() => {
  makeStore();
  st.set({ loadEditTestItemModal: null } as never);
});
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

const formOf = () => (st.get() as unknown as FormState).loadEditTestItemForm;
const text = () => document.body.textContent ?? "";
const show = async (edit: unknown, props: { loading?: ReactNode } = {}) => {
  const mounted = await mountSuspense(
    <AgentProvider surface={new AgenticSurface()}>
      <Edit slice={slice} type="form" draft={false} edit={edit as never} {...props}>
        <p>item form</p>
      </Edit>
    </AgentProvider>,
  );
  unmount = mounted.unmount;
  return mounted;
};
describe("Load.Edit", () => {
  test("opens a stored record's form under its id, and a new one on the values it was given", async () => {
    await show(savedItem);
    await waitFor(() => text().includes("item form"));
    expect(text()).toContain("item form");
    expect(formOf()).toMatchObject({ id: itemId, title: "saved" });
    await unmount?.();

    makeStore();
    st.set({ loadEditTestItemModal: null } as never);
    await show({ title: "a first title" });
    await waitFor(() => formOf().title === "a first title");
    expect(text()).toContain("item form");
    expect(formOf().title).toBe("a first title");
    expect(formOf().id).not.toBe(itemId);
  });

  test("shows the page's own fallback until a record not waited for arrives, then its form", async () => {
    const read = Promise.withResolvers<typeof savedItem>();
    await show(read.promise, { loading: <p>reading the item</p> });
    expect(text()).toContain("reading the item");
    expect(text()).not.toContain("item form");
    await act(async () => read.resolve(savedItem));
    await waitFor(() => text().includes("item form"));
    expect(text()).not.toContain("reading the item");
    expect(formOf()).toMatchObject({ id: itemId, title: "saved" });
  });
});
