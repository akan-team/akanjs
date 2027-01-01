import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { moveRangesOut } from "./liveRange.fixture";
import { allByRole, byRole, l, mountAsync, nameOf, pressKey, setTestEnv } from "./testHelpers.fixture";

let Button: typeof import("./Button").Button;
let Dropdown: typeof import("./Dropdown").Dropdown;
let Modal: typeof import("./Modal").Modal;
let Pagination: typeof import("./Pagination").Pagination;
let Popconfirm: typeof import("./Popconfirm").Popconfirm;

beforeAll(async () => {
  setTestEnv("lostfocustest");
  goTo("/");
  moveRangesOut();
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ Button } = await import("./Button"));
  ({ Dropdown } = await import("./Dropdown"));
  ({ Modal } = await import("./Modal"));
  ({ Pagination } = await import("./Pagination"));
  ({ Popconfirm } = await import("./Popconfirm"));
});

const goTo = (path: string) =>
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`http://localhost${path}`);
const frames = async () => {
  for (let i = 0; i < 6; i += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 16));
    });
};
const press = async (name: string) => {
  pressKey(byRole("button", name), "Enter");
  await frames();
};
const at = () => {
  const focused = document.activeElement;
  return !focused || focused === document.body ? "nothing" : nameOf(focused);
};
let unmount = () => undefined as void;
const draw = async (node: ReactNode) => {
  ({ unmount } = await mountAsync(node));
};
afterEach(() => {
  unmount();
  goTo("/");
});

interface ListProps {
  rows: string[];
  renderRow: (row: string, remove: () => void) => ReactNode;
}
const List = ({ rows: initial, renderRow }: ListProps) => {
  const [rows, setRows] = useState(initial);
  return (
    <>
      <button type="button">New</button>
      <ul>
        {rows.map((row) => (
          <li key={row}>{renderRow(row, () => setRows((was) => was.filter((one) => one !== row)))}</li>
        ))}
      </ul>
      <button type="button">Help</button>
    </>
  );
};

describe("the focus of a control that goes with its row", () => {
  const plain = (row: string, remove: () => void) => <Button onClick={remove}>{`Remove ${row}`}</Button>;

  test("goes to the next row, at the end to the one before it, and out of an empty list to what follows it", async () => {
    await draw(<List rows={["one", "two", "three"]} renderRow={plain} />);
    await press("Remove two");
    expect(at()).toBe("Remove three");
    await press("Remove three");
    expect(at()).toBe("Remove one");
    await press("Remove one");
    expect(at()).toBe("Help");
  });

  test("is not lost to a question asked first, whether the row goes at once or later", async () => {
    await draw(
      <List
        rows={["one", "two", "three"]}
        renderRow={(row, remove) => (
          <Popconfirm title="Sure?" onConfirm={row === "one" ? remove : () => void setTimeout(() => act(remove), 30)}>
            <button type="button">{row}</button>
          </Popconfirm>
        )}
      />,
    );
    await press("one");
    await press("base.ok");
    expect(at()).toBe("two");
    await press("two");
    await press("base.ok");
    expect(at()).toBe("three");
  });

  test("nor to a dialog that goes with the row it was opened from, out of its menu", async () => {
    const Row = ({ row, remove }: { row: string; remove: () => void }) => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Dropdown
            value={`More of ${row}`}
            content={
              <li>
                <button type="button" onClick={() => setOpen(true)}>{`Remove ${row}`}</button>
              </li>
            }
          />
          <Modal open={open} aria-label="Remove" action={<Button onClick={remove}>Yes</Button>}>
            Sure?
          </Modal>
        </>
      );
    };
    await draw(<List rows={["one", "two"]} renderRow={(row, remove) => <Row row={row} remove={remove} />} />);
    await press("More of one");
    await press("Remove one");
    await press("Yes");
    expect(at()).toBe("More of two");
  });

  test("nor to a question asked in the row's menu", async () => {
    await draw(
      <List
        rows={["one", "two"]}
        renderRow={(row, remove) => (
          <Dropdown
            value={`More of ${row}`}
            content={
              <li>
                <Popconfirm title="Sure?" onConfirm={() => void setTimeout(() => act(remove), 30)}>
                  <button type="button">{`Remove ${row}`}</button>
                </Popconfirm>
              </li>
            }
          />
        )}
      />,
    );
    await press("More of one");
    await press("Remove one");
    await press("base.ok");
    expect(at()).toBe("More of two");
  });

  test("goes to the control drawn in its place", async () => {
    const Task = () => {
      const [isStarted, setIsStarted] = useState(false);
      return isStarted ? (
        <Button key="done">Complete</Button>
      ) : (
        <Button onClick={() => setIsStarted(true)}>Start</Button>
      );
    };
    await draw(
      <>
        <Task />
        <Button>Next task</Button>
      </>,
    );
    await press("Start");
    expect(at()).toBe("Complete");
  });

  test("is left alone for a pointer, and where the press moved to another page", async () => {
    await draw(<List rows={["one", "two", "three"]} renderRow={plain} />);
    const one = byRole("button", "Remove one");
    one.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    one.focus();
    act(() => one.click());
    await frames();
    expect(at()).toBe("nothing");
    pressKey(byRole("button", "New"), "Enter");
    const two = byRole("button", "Remove two");
    two.focus();
    two.addEventListener("click", () => goTo("/elsewhere"), { once: true });
    act(() => two.click());
    await frames();
    expect(at()).toBe("nothing");
  });
});

describe("a pager at its ends", () => {
  test("keeps the focus on the step that reached the last page, which then takes no press", async () => {
    const onPageSelect = mock((_page: number) => undefined);
    const Pager = () => {
      const [page, setPage] = useState(2);
      return (
        <Pagination
          currentPage={page}
          total={30}
          itemsPerPage={10}
          onPageSelect={(next) => {
            onPageSelect(next);
            setPage(next);
          }}
        />
      );
    };
    await draw(<Pager />);
    await press("base.nextPage");
    expect(at()).toBe("base.nextPage");
    expect(byRole("button", "base.nextPage").getAttribute("aria-disabled")).toBe("true");
    expect(byRole("button", "base.previousPage").getAttribute("aria-disabled")).toBeNull();
    act(() => byRole("button", "base.nextPage").click());
    expect(onPageSelect.mock.calls).toEqual([[3]]);
    expect(allByRole("button").filter((button) => button.matches(":disabled"))).toEqual([]);
  });
});
