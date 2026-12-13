import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import path from "node:path";
import { act, type ReactNode, useEffect } from "react";
import { itemFixtureOf, l, mountSuspense, rootSliceArgs, setTestEnv, waitFor } from "../testHelpers.fixture";

let ListContainer: typeof import("./ListContainer").default;
let CardList: typeof import("./CardList").default;
let TableList: typeof import("./TableList").default;
let makeStore: (state?: Record<string, unknown>) => void;
let st: typeof import("akanjs/store").st;

const slice = { refName: "editModalTestItem", sliceName: "editModalTestItem", argLength: 2 };
const rowCount = 100;
const rowIds = Array.from({ length: rowCount }, (_, idx) => `aaaaaaaaaaaaaaaaaaaaa${String(idx).padStart(3, "0")}`);

const mounted = { edit: new Set<object>(), view: new Set<object>() };
const editIds = () => [...mounted.edit].map((props) => (props as { id?: string }).id);
const countingModal = (kind: keyof typeof mounted) =>
  function CountingModal(props: { children?: ReactNode }) {
    useEffect(() => {
      mounted[kind].add(props);
      return () => void mounted[kind].delete(props);
    });
    return <div data-modal={kind}>{props.children}</div>;
  };

beforeAll(async () => {
  mock.module(path.resolve(import.meta.dir, "../Model/EditModal.tsx"), () => ({ default: countingModal("edit") }));
  mock.module(path.resolve(import.meta.dir, "../Model/ViewModal.tsx"), () => ({ default: countingModal("view") }));
  setTestEnv("editmodaltest");
  const { Light, Insight, storeMaker } = await itemFixtureOf("editModalTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map(), filterQueryMap: new Map([[slice.refName, { any: [] }]]) },
  } as never);
  makeStore = storeMaker({
    root: "editModalTestRoot",
    calls: {
      editModalTestItemList: mock(async () => rowIds.map((id) => new Light({ id, title: id }))),
      editModalTestItemInsight: mock(async () => new Insight({ count: rowCount })),
    },
    sliceArgs: rootSliceArgs,
  });
  ({ st } = await import("akanjs/store"));
  ({ default: ListContainer } = await import("./ListContainer"));
  ({ default: CardList } = await import("./CardList"));
  ({ default: TableList } = await import("./TableList"));
});

beforeEach(() => {
  makeStore();
  st.set({ editModalTestItemOperation: "sleep" } as never);
});

const setForm = (id: string | null) =>
  act(async () => {
    st.set({ editModalTestItemForm: { id, title: "" } } as never);
  });
const renderTemplate = ({ editModalTestItemId }: { editModalTestItemId?: string }) => (
  <i data-template={editModalTestItemId ?? "new"} />
);
const renderView = () => <b>view</b>;
const listed = () => (st.get() as unknown as { editModalTestItemList: { length: number } }).editModalTestItemList;

describe("Data lists and their modals", () => {
  test.each(["card", "list"] as const)(
    "a 100-row %s listing mounts one edit modal and one view modal, whichever record is open",
    async (type) => {
      const { container, unmount } = await mountSuspense(
        <ListContainer
          slice={slice}
          type={type}
          renderItem={() => <span>row</span>}
          renderTemplate={renderTemplate}
          renderView={renderView}
        />,
      );
      await waitFor(() => listed().length === rowCount && mounted.edit.size > 0);
      expect(mounted.edit.size).toBe(1);
      expect(mounted.view.size).toBe(1);
      expect(editIds()).toEqual([undefined]);
      expect(container.querySelectorAll("[data-template]")).toHaveLength(1);
      expect(container.querySelector("[data-template]")?.getAttribute("data-template")).toBe("new");

      await setForm(rowIds[42]);
      expect(editIds()).toEqual([rowIds[42]]);
      expect(container.querySelector("[data-template]")?.getAttribute("data-template")).toBe(rowIds[42]);

      await setForm("bbbbbbbbbbbbbbbbbbbbbbbb");
      expect(editIds()).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbb"]);

      await setForm(null);
      expect(editIds()).toEqual([undefined]);
      unmount();
      expect(mounted.edit.size + mounted.view.size).toBe(0);
    },
  );

  test("a list drawn alone mounts an editor only for the record a form holds, and never takes a new form", async () => {
    const init = { query: {} } as never;
    const { unmount } = await mountSuspense(
      <>
        <CardList
          slice={slice}
          init={init}
          columns={["id"]}
          renderItem={() => <span>row</span>}
          renderTemplate={renderTemplate}
          renderView={renderView}
        />
        <TableList slice={slice} columns={["id"]} renderTemplate={renderTemplate} />
        <TableList slice={slice} columns={["id"]} />
      </>,
    );
    await waitFor(() => listed().length === rowCount);
    expect(mounted.edit.size).toBe(0);
    expect(mounted.view.size).toBe(1);

    await setForm(rowIds[7]);
    expect(editIds()).toEqual([rowIds[7], rowIds[7]]);
    unmount();
  });
});
