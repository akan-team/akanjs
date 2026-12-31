import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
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
let client: typeof import("akanjs/client");
let path = "/";
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let unmount: (() => unknown) | null = null;

beforeAll(async () => {
  setTestEnv("loadedittest");
  const { Full, storeMaker } = await itemFixtureOf(refName);
  client = await import("akanjs/client");
  client.registerClientRuntime({
    usePage: () => ({ path, lang: "en", l }),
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

  describe("on a page that stays mounted from one address to the next (`remount: false`)", () => {
    const type = (title: string) =>
      act(async () => (st.do as unknown as Record<string, (title: string) => void>).setTitleOnLoadEditTestItem(title));
    const at = (pathname: string, edit: unknown, pageState: object = { remount: false }) => {
      path = pathname;
      return (
        <client.pathContext.Provider value={{ location: { pathname, pathRoute: { pageState } } } as never}>
          <AgentProvider surface={new AgenticSurface()}>
            <Edit slice={slice} type="form" edit={edit as never}>
              <p>item form</p>
            </Edit>
          </AgentProvider>
        </client.pathContext.Provider>
      );
    };
    const openAt = async (node: ReactNode) => {
      const container = document.body.appendChild(document.createElement("div"));
      const root = createRoot(container);
      unmount = async () => {
        await act(async () => root.unmount());
        container.remove();
      };
      const show = (next: ReactNode) =>
        act(async () => {
          root.render(next);
          await Bun.sleep(20);
        });
      await show(node);
      return show;
    };
    afterEach(() => {
      path = "/";
      localStorage.clear();
    });

    test("a new form on the same values starts over at the next address, and its words wait at their own", async () => {
      const show = await openAt(at("/room/a", { title: "" }));
      await type("words for a");
      await show(at("/room/a", { title: "" }));
      expect(formOf().title).toBe("words for a");

      await show(at("/room/b", { title: "" }));
      expect(formOf().title).toBe("");
      await type("words for b");
      await show(at("/room/a", { title: "" }));
      expect(formOf().title).toBe("words for a");
      await show(at("/room/b", { title: "" }));
      expect(formOf().title).toBe("words for b");
    });

    test("a form of a stored record keeps what is typed, as the record is the same one", async () => {
      const show = await openAt(at("/room/a", savedItem));
      await type("still typing");
      await show(at("/room/b", savedItem));
      expect(formOf()).toMatchObject({ id: itemId, title: "still typing" });
    });

    test("any other page keeps a new form as it is, whatever its address", async () => {
      const show = await openAt(at("/room/a", { title: "" }, {}));
      await type("words for a");
      await show(at("/room/b", { title: "" }, {}));
      expect(formOf().title).toBe("words for a");
    });
  });
});
