import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, Activity, type ReactNode, useState } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let EditModal: typeof import("./EditModal").default;
let View: typeof import("../Load/View").default;
let ViewEditModal: typeof import("./ViewEditModal").default;
let PageActivity: typeof import("akanjs/client").pageActivityContext.Provider;
let st: typeof import("akanjs/store").st;
let Full: Awaited<ReturnType<typeof itemFixtureOf<"underTestItem">>>["Full"];
let makeStore: () => void;
let isOffline = false;
let readMs = 1;
let sent: unknown[] = [];

const ann = "6ad7bb63f23a4492fe89855b";
const bob = "6ad7bb63f23a4492fe89855c";
const slice = { refName: "underTestItem", sliceName: "underTestItem", argLength: 1 };
const updatedAt = new Date("2026-10-24T00:00:00.000Z");
const recordOf = (id: string, title = id === ann ? "Ann" : "Bob") => new Full().set({ id, title, updatedAt } as never);
const servedOf = (id: string) => ({
  refName: "underTestItem",
  underTestItemObj: { id, title: id === ann ? "Ann" : "Bob", updatedAt },
  underTestItemViewAt: new Date(),
});
interface State {
  underTestItem: { title: string } | null;
  underTestItemModal: string | null;
  underTestItemForm: { title: string };
}
const state = () => st.get() as unknown as State;
const ask = (name: string, ...args: unknown[]) =>
  act(
    async () => void (await (st.do as unknown as { [name: string]: (...args: unknown[]) => unknown })[name](...args)),
  );
const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const text = () => document.body.textContent ?? "";
const typed = async (title: string) => {
  await ask("setTitleOnUnderTestItem", title);
  await pause(600);
};

beforeAll(async () => {
  setTestEnv("undertest");
  const fixture = await itemFixtureOf("underTestItem");
  Full = fixture.Full;
  const client = await import("akanjs/client");
  PageActivity = client.pageActivityContext.Provider;
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["underTestItem", ["latest"]]]) },
  } as never);
  makeStore = fixture.storeMaker({
    root: "underTestRoot",
    calls: {
      underTestItem: mock(async (id: string) => {
        if (isOffline) {
          await new Promise((done) => setTimeout(done, readMs));
          throw new Error("base.error.offline");
        }
        return recordOf(id);
      }),
      updateUnderTestItem: mock(async (id: string, { title }: { title: string }, named?: object) => {
        sent = [title, named];
        return new Full().set({ id, title, updatedAt: new Date() } as never);
      }),
    },
  });
  ({ st } = await import("akanjs/store"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ default: View } = await import("../Load/View"));
  ({ default: ViewEditModal } = await import("./ViewEditModal"));
});

/** An app's stack of pages, each kept under the next: the one in front, the one under it, and the rest out of sight. */
const stackOf = async (pages: ReactNode[], first = 0) => {
  makeStore();
  localStorage.clear();
  isOffline = false;
  readMs = 1;
  st.set({ underTestItemModal: null, underTestItem: null } as never);
  let go = (_: number) => undefined as void;
  const Stack = () => {
    const [front, setFront] = useState(first);
    go = setFront;
    return pages.slice(0, front + 1).map((page, at) => {
      const activity = at === front ? "current" : at === front - 1 ? "prev" : "hidden";
      return (
        <Activity key={at} mode={activity === "hidden" ? "hidden" : "visible"}>
          <PageActivity value={{ activity, focused: at === front }}>{page}</PageActivity>
        </Activity>
      );
    });
  };
  const { unmount } = await mountSuspense(
    <AgentProvider surface={new AgenticSurface()}>
      <Stack />
    </AgentProvider>,
  );
  return { go: (to: number) => act(async () => go(to)), unmount };
};

const formOf = (words: string, edit?: object, id?: string) => (
  <EditModal slice={slice} type="form" id={id} edit={edit as never} renderSubmit={false}>
    <div>{words}</div>
  </EditModal>
);
const list = () => (
  <>
    <EditModal slice={slice}>
      <div>dialog for a new one</div>
    </EditModal>
    <EditModal slice={slice} id={bob}>
      <div>dialog of Bob</div>
    </EditModal>
  </>
);

for (const [what, id] of [
  ["a new form", undefined],
  ["a record", ann],
] as const)
  describe(`the second step of ${what}, on a page over the first`, () => {
    const steps = () => [formOf("first step", id ? servedOf(id) : { title: "" }), formOf("second step", undefined, id)];

    test("has its words again after a dialog was opened and closed on a page over it", async () => {
      const { go, unmount } = await stackOf([...steps(), list()]);
      await go(1);
      await typed("words");
      await go(2);
      await ask("newUnderTestItem");
      expect(text()).toContain("dialog for a new one");
      await ask("setUnderTestItemModal", null);
      await go(1);
      await waitFor(() => text().includes("second step"));
      expect(state().underTestItemForm.title).toBe("words");
      unmount();
    });

    test("is there where the app starts on it", async () => {
      const { unmount } = await stackOf(steps(), 1);
      await waitFor(() => text().includes("second step"));
      expect(state().underTestItemForm.title).toBe(id ? "Ann" : "");
      unmount();
    });

    test("stays closed once its person closed it", async () => {
      const { go, unmount } = await stackOf([...steps(), list()]);
      await go(1);
      await ask("setUnderTestItemModal", null);
      await go(2);
      await ask("newUnderTestItem");
      await ask("setUnderTestItemModal", null);
      await go(1);
      await pause(50);
      expect(text()).not.toContain("second step");
      expect(state().underTestItemModal).toBeNull();
      unmount();
    });
  });

describe("a detail page under the one in front", () => {
  const detail = () => <View view={servedOf(ann) as never} renderView={() => "detail"} />;

  test("opens its record for a page that reads it, where the app starts on that page", async () => {
    const { unmount } = await stackOf([detail(), <p key="reader">reader</p>], 1);
    await waitFor(() => state().underTestItem?.title === "Ann");
    unmount();
  });

  test("opens no viewer dialog of the page in front, where the app starts on that page", async () => {
    const viewer = <ViewEditModal slice={slice} renderView={() => "viewer dialog"} renderTemplate={() => null} />;
    const { go, unmount } = await stackOf([detail(), viewer], 1);
    await waitFor(() => state().underTestItem?.title === "Ann");
    expect(text()).not.toContain("viewer dialog");
    await ask("viewUnderTestItem", bob);
    expect(text()).toContain("viewer dialog");
    await go(0);
    expect(text()).toContain("detail");
    unmount();
  });

  test("leaves the form in front open", async () => {
    const { unmount } = await stackOf([detail(), formOf("form in front", { title: "own" })], 1);
    await waitFor(() => text().includes("form in front"));
    expect(state().underTestItemModal).toBe("edit");
    expect(state().underTestItemForm.title).toBe("own");
    unmount();
  });
});

test("words typed in a record's form are in it again where the read on the way back fails", async () => {
  const { go, unmount } = await stackOf([formOf("page form", servedOf(ann)), list()]);
  await typed("words");
  await go(1);
  await ask("editUnderTestItem", bob);
  await ask("setTitleOnUnderTestItem", "Bobby");
  await ask("submitUnderTestItem");
  isOffline = true;
  await go(0);
  await waitFor(() => state().underTestItemForm.title === "words");
  expect(text()).toContain("page form");
  unmount();
});

test("words typed while that read is still to fail stay, and a save sends them", async () => {
  const { go, unmount } = await stackOf([formOf("page form", servedOf(ann)), list()]);
  await typed("words");
  await go(1);
  await ask("editUnderTestItem", bob);
  await ask("setTitleOnUnderTestItem", "Bobby");
  await ask("submitUnderTestItem");
  isOffline = true;
  readMs = 200;
  await go(0);
  await ask("setTitleOnUnderTestItem", "typed meanwhile");
  await pause(400);
  expect(state().underTestItemForm.title).toBe("typed meanwhile");
  isOffline = false;
  await ask("submitUnderTestItem");
  expect(sent).toEqual(["typed meanwhile", undefined]);
  unmount();
});
