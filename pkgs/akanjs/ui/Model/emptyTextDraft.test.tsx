import "../../test/registerDom";
import { beforeAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "noteItem";
const slice = { refName, sliceName: refName, argLength: 0 } as never;
interface Note {
  title: string;
  content: string;
}
let New: typeof import("./New").default;
let StoreRegistry: typeof import("../../store/storeRegistry").StoreRegistry;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;

beforeAll(async () => {
  setTestEnv("emptytextdraft");
  const { storeMaker } = await itemFixtureOf(refName, (field) => ({ content: field(String, { default: "" }) }));
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/note", lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
  } as never);
  makeStore = storeMaker({ root: "emptyTextDraftRoot", calls: { noteItemList: mock(async () => []) } });
  ({ st } = await import("akanjs/store"));
  ({ StoreRegistry } = await import("../../store/storeRegistry"));
  ({ default: New } = await import("./New"));
});

const formNow = () => (st.get() as unknown as { noteItemForm: Note }).noteItemForm;
const Template = () => {
  const { content } = (st.use as unknown as { noteItemForm: () => Note }).noteItemForm();
  return <p>{`${content.length} of 500 letters`}</p>;
};
const open = async () => {
  makeStore();
  st.set({ noteItemModal: null } as never);
  const surface = new AgenticSurface();
  const { unmount } = await mountSuspense(
    <AgentProvider surface={surface}>
      <New slice={slice}>
        <Template />
      </New>
    </AgentProvider>,
  );
  await waitFor(() => surface.snapshot().tools.some(({ name }) => name === "newNoteItem"));
  await act(async () => void (await surface.call("newNoteItem", {})));
  await act(async () => void (await Bun.sleep(20)));
  return unmount;
};

test("a new form whose draft comes back holds an untouched text with an empty default as text, not as null", async () => {
  const leave = await open();
  expect(formNow().content).toBe("");
  await act(async () =>
    (st.do as unknown as { setTitleOnNoteItem: (title: string) => void }).setTitleOnNoteItem("Typed"),
  );
  StoreRegistry.instance.flushDrafts();
  await leave();
  const leaveAgain = await open();
  expect(formNow()).toMatchObject({ title: "Typed", content: "" });
  expect(document.body.textContent).toContain("0 of 500 letters");
  await leaveAgain();
});
