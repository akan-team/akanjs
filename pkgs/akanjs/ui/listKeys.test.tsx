import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { allByRole, byRole, mountAsync, nameOf, pressKey, setTestEnv } from "./testHelpers.fixture";

let Pagination: typeof import("./Pagination").Pagination;
let Tab: typeof import("./Tab").Tab;
let DraggableList: typeof import("./DraggableList").DraggableList;
let Table: typeof import("./Table").Table;
let Dashboard: typeof import("./Data/Dashboard").default;

beforeAll(async () => {
  setTestEnv("listkeystest");
  const { registerClientRuntime } = await import("akanjs/client");
  const l = Object.assign(
    (key: string, param: Record<string, unknown> = {}) => [key, ...Object.values(param)].join(" "),
    { _: (key: string) => key },
  );
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);
  await import("akanjs/store");
  ({ Pagination } = await import("./Pagination"));
  ({ Tab } = await import("./Tab"));
  ({ DraggableList } = await import("./DraggableList"));
  ({ Table } = await import("./Table"));
  ({ default: Dashboard } = await import("./Data/Dashboard"));
});

const shown = async (node: ReactNode, check: () => void | Promise<void>) => {
  const { unmount } = await mountAsync(node);
  try {
    await check();
  } finally {
    unmount();
  }
};
const frame = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

test("a pager is a named part of the page, and its steps are named in the reader's language", async () => {
  await shown(
    <>
      <Pagination currentPage={2} total={30} itemsPerPage={10} onPageSelect={() => undefined} />
      <Pagination aria-label="Orders" currentPage={1} total={30} itemsPerPage={10} onPageSelect={() => undefined} />
    </>,
    () => {
      const pager = byRole("navigation", "base.pages");
      byRole("navigation", "Orders");
      byRole("button", "base.previousPage", pager);
      byRole("button", "base.nextPage", pager);
      expect(byRole("button", "2", pager).getAttribute("aria-current")).toBe("page");
    },
  );
});

test("the tile a list is narrowed by is told, not only drawn", async () => {
  const slice = { refName: "order", sliceName: "order", argLength: 2 };
  const Tiles = () => {
    const [queryKey, setQueryKey] = useState("any");
    return (
      <Dashboard
        slice={slice}
        summary={{ paid: 3, late: 1 }}
        columns={["paid", "late"]}
        queryMap={{ paid: { queryKey: "byPaid" }, late: { queryKey: "byLate" } }}
        queryKey={queryKey}
        onSelect={(setting) => setQueryKey(setting.queryKey)}
      />
    );
  };
  await shown(<Tiles />, () => {
    const pressed = () => allByRole("button").map((tile) => tile.getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["false", "false"]);
    pressKey(allByRole("button")[1] as HTMLElement, "Enter");
    expect(pressed()).toEqual(["false", "true"]);
  });
});

test("a page picked by keyboard keeps the focus on its own number", async () => {
  const Pager = () => {
    const [page, setPage] = useState(6);
    return <Pagination currentPage={page} total={300} itemsPerPage={10} onPageSelect={setPage} />;
  };
  await shown(<Pager />, () => {
    pressKey(byRole("button", "8"), "Enter");
    expect(allByRole("button").map(nameOf)).toContain("10");
    expect(document.activeElement).toBe(byRole("button", "8"));
    expect(document.activeElement?.getAttribute("aria-current")).toBe("page");
  });
});

test("a tab that starts on a menu that is off shows the first one that is on", async () => {
  await shown(
    <Tab defaultMenu="one">
      <Tab.Menus>
        <Tab.Menu menu="one" disabled>
          One
        </Tab.Menu>
        <Tab.Menu menu="two">Two</Tab.Menu>
      </Tab.Menus>
      <Tab.Panel menu="one">First</Tab.Panel>
      <Tab.Panel menu="two">Second</Tab.Panel>
    </Tab>,
    () => {
      expect(byRole("tab", "Two").getAttribute("aria-selected")).toBe("true");
      expect(byRole("tabpanel", "Two").classList.contains("hidden")).toBe(false);
    },
  );
});

test("the arrows walk a tab list, and the panel shown is named by its tab", async () => {
  await shown(
    <Tab defaultMenu="one">
      <Tab.Menus aria-label="Sections">
        <Tab.Menu menu="one">One</Tab.Menu>
        <Tab.Menu menu="off" disabled>
          Off
        </Tab.Menu>
        <Tab.Menu menu="two">Two</Tab.Menu>
      </Tab.Menus>
      <Tab.Panel menu="one">first</Tab.Panel>
      <Tab.Panel menu="two">second</Tab.Panel>
    </Tab>,
    () => {
      byRole("tablist", "Sections");
      const [one, two] = [byRole("tab", "One"), byRole("tab", "Two")];
      expect(byRole("tabpanel", "One").textContent).toBe("first");
      expect(one.getAttribute("aria-controls")).toBe(byRole("tabpanel", "One").id);
      pressKey(one, "ArrowRight");
      expect(document.activeElement).toBe(two);
      pressKey(two, "ArrowRight");
      expect(document.activeElement).toBe(one);
      pressKey(one, "End");
      pressKey(two, "Enter");
      expect(two.getAttribute("aria-selected")).toBe("true");
    },
  );
});

describe("DraggableList with a keyboard", () => {
  test("the arrows move a row by its handle, the focus goes with it, and the new place is said", async () => {
    const onRemove = mock(() => undefined);
    const List = () => {
      const [rows, setRows] = useState(["a", "b", "c"]);
      return (
        <DraggableList onChange={(next: string[]) => setRows(next)} onRemove={onRemove}>
          {rows.map((row) => (
            <DraggableList.Item key={row} value={row} cursor removable>
              {row}
            </DraggableList.Item>
          ))}
        </DraggableList>
      );
    };
    await shown(<List />, async () => {
      const handles = () =>
        allByRole("button")
          .map(nameOf)
          .filter((name) => name.startsWith("base.moveItem"));
      const saidPlace = () => document.querySelector('[aria-live="polite"]')?.textContent;
      expect(handles()).toEqual(["base.moveItem a", "base.moveItem b", "base.moveItem c"]);
      pressKey(byRole("button", "base.moveItem a"), "ArrowDown");
      await frame();
      expect(handles()).toEqual(["base.moveItem b", "base.moveItem a", "base.moveItem c"]);
      expect(document.activeElement).toBe(byRole("button", "base.moveItem a"));
      expect(saidPlace()).toBe("base.itemMoved 2 3");
      pressKey(byRole("button", "base.moveItem b"), "ArrowUp");
      expect(handles()[0]).toBe("base.moveItem b");
      act(() => byRole("button", "base.removeItem c").click());
      expect(onRemove).toHaveBeenCalledTimes(1);
    });
  });
});

describe("DraggableList with a finger", () => {
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  const dragged = async (end: "pointerup" | "pointercancel", onChange: (rows: string[]) => void) =>
    await shown(
      <DraggableList onChange={onChange} onRemove={() => undefined}>
        {["a", "b", "c"].map((row) => (
          <DraggableList.Item key={row} value={row} cursor>
            {row}
          </DraggableList.Item>
        ))}
      </DraggableList>,
      async () => {
        const handle = byRole("button", "base.moveItem a");
        expect(handle.classList.contains("touch-none")).toBe(true);
        const pointer = (type: string, clientY: number) =>
          new PointerEvent(type, { bubbles: true, pointerId: 1, buttons: 1, clientX: 0, clientY });
        await act(async () => {
          handle.dispatchEvent(pointer("pointerdown", 0));
          handle.dispatchEvent(pointer("pointermove", 30));
          handle.dispatchEvent(pointer("pointermove", 50));
          handle.dispatchEvent(pointer(end, 50));
        });
        await frame();
      },
    );

  test("a row let go of keeps its new place, and one the browser took the finger from goes back", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 40 });
    try {
      const onChange = mock((_: string[]) => undefined);
      await dragged("pointercancel", onChange);
      expect(onChange).not.toHaveBeenCalled();
      await dragged("pointerup", onChange);
      expect(onChange.mock.calls.map(([rows]) => rows)).toEqual([["b", "a", "c"]]);
    } finally {
      if (height) Object.defineProperty(HTMLElement.prototype, "clientHeight", height);
    }
  });
});

test("a table row that opens something opens with Enter, and a control inside it keeps its own key", async () => {
  const onClick = mock(() => undefined);
  await shown(
    <Table
      columns={[
        { title: "Name", dataIndex: "name" },
        { title: "", dataIndex: "id", render: () => <button type="button">Edit</button> },
      ]}
      dataSource={[{ id: "1", name: "Kim" }]}
      onRow={() => ({ onClick })}
      loading
    />,
    () => {
      const row = document.querySelector("tbody tr");
      if (!(row instanceof HTMLElement)) throw new Error("no row");
      expect(row.tabIndex).toBe(0);
      expect(row.closest("table")?.getAttribute("aria-busy")).toBe("true");
      pressKey(row, "Enter");
      expect(onClick).toHaveBeenCalledTimes(1);
      act(() => {
        byRole("button", "Edit").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(onClick).toHaveBeenCalledTimes(1);
    },
  );
});

test("a toast is put into a live region that was there before it", async () => {
  const { Messages } = await import("./System/Messages");
  const { ShellState } = await import("akanjs/client");
  await shown(<Messages />, async () => {
    const region = document.querySelector('[aria-live="polite"]');
    expect(region?.textContent).toBe("");
    act(() => ShellState.showMessage({ type: "success", key: "saved", duration: 0, content: "Saved" }));
    await frame();
    expect(region?.textContent).toBe("Saved");
    byRole("button", "base.close");
    act(() => ShellState.hideMessage("saved"));
  });
});
