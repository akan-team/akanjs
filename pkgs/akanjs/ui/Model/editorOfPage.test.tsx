import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, Activity, createContext, type ReactNode, useContext } from "react";
import { createRoot } from "react-dom/client";
import { itemFixtureOf, l, setTestEnv } from "../testHelpers.fixture";

const refName = "pageItem";
const slice = { refName, sliceName: refName, argLength: 0 } as never;
const id = "6ad7bb63f23a4492fe89855b";
const Path = createContext("/");
let EditModal: typeof import("./EditModal").default;
let run: (action: string, ...args: unknown[]) => Promise<void>;
let titleNow: () => string;
let makeStore: () => void;
const read = mock();

beforeAll(async () => {
  setTestEnv("editorofpage");
  const { Full, storeMaker } = await itemFixtureOf(refName);
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: useContext(Path), lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
  } as never);
  makeStore = storeMaker({
    root: "editorOfPageRoot",
    calls: { pageItem: read },
  });
  read.mockImplementation(async () => new Full({ id, title: "Saved" } as never));
  const { st } = await import("akanjs/store");
  run = async (action, ...args) =>
    void (await (st.do as unknown as Record<string, (...given: unknown[]) => unknown>)[action](...args));
  titleNow = () => (st.get() as unknown as { pageItemForm: { title: string } }).pageItemForm.title;
  ({ default: EditModal } = await import("./EditModal"));
});
beforeEach(() => makeStore());

const pages = async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const goTo = (path: string, editor: ReactNode) =>
    act(async () =>
      root.render(
        <Path.Provider key={path} value={path}>
          {editor}
        </Path.Provider>,
      ),
    );
  return { goTo, leave: () => act(async () => root.unmount()) };
};
const isShown = (words: string) => !!document.body.textContent?.includes(words);

describe("a form an action opened on the page before", () => {
  test.each([
    ["a new one", ["newPageItem"], undefined],
    ["a record", ["editPageItem", id], id],
  ])("%s goes on in the page that is its form, and not in the dialog of a page", async (_, [action, ...args], own) => {
    const { goTo, leave } = await pages();
    const editorOf = (type: "form" | "modal", words: string) => (
      <EditModal slice={slice} id={own} type={type}>
        {words}
      </EditModal>
    );
    for (const [type, expected] of [
      ["form", true],
      ["modal", false],
    ] as const) {
      await goTo("/list", editorOf("modal", "in a dialog"));
      await act(() => run(action, ...args));
      expect(isShown("in a dialog")).toBe(true);
      await goTo(`/${type}`, editorOf(type, "in the next page"));
      expect([type, isShown("in the next page")]).toEqual([type, expected]);
    }
    await leave();
  });
});

test.each([
  ["as it was left", 0, "Typed", 0],
  ["read again once its record is over a minute old", 61_000, "Saved", 2],
])("a form without drafts that the stack kept under another page is %s", async (_, ageMs, title, reads) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const pageItemViewAt = new Date(Date.now() - ageMs);
  const edit = { refName, pageItemObj: { id, title: "Saved", updatedAt: new Date(0) }, pageItemViewAt };
  const draw = (mode: "visible" | "hidden") =>
    act(async () =>
      root.render(
        <Activity mode={mode}>
          <EditModal slice={slice} type="form" draft={false} edit={edit as never}>
            <p>the form</p>
          </EditModal>
        </Activity>,
      ),
    );
  await draw("visible");
  await act(() => run("setTitleOnPageItem", "Typed"));
  await draw("hidden");
  await draw("visible");
  expect([isShown("the form"), titleNow(), read.mock.calls.length]).toEqual([true, title, reads]);
  await act(async () => root.unmount());
});
