import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { allByRole, byRole, descriptionOf, l, mountAsync, nameOf, pressKey, setTestEnv } from "./testHelpers.fixture";

let Popconfirm: typeof import("./Popconfirm").Popconfirm;
let Dropdown: typeof import("./Dropdown").Dropdown;
let Modal: typeof import("./Modal").Modal;
let Dialog: typeof import("./Dialog").Dialog;
let Field: typeof import("./Field").Field;
let Input: typeof import("./Input").Input;
let BottomSheet: typeof import("./BottomSheet").BottomSheet;
let Sider: typeof import("./Layout/Sider").Sider;

beforeAll(async () => {
  setTestEnv("overlaykeystest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ Popconfirm } = await import("./Popconfirm"));
  ({ Dropdown } = await import("./Dropdown"));
  ({ Modal } = await import("./Modal"));
  ({ Dialog } = await import("./Dialog"));
  ({ Field } = await import("./Field"));
  ({ Input } = await import("./Input"));
  ({ BottomSheet } = await import("./BottomSheet"));
  ({ Sider } = await import("./Layout/Sider"));
});

const frames = async () => {
  for (let i = 0; i < 6; i += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 16));
    });
};
const press = async (el: Element | null, key: string) => {
  if (!el) throw new Error("nothing has the focus");
  pressKey(el, key);
  await frames();
};
const shown = async (node: ReactNode, check: () => Promise<void>) => {
  const { unmount } = await mountAsync(node);
  try {
    await check();
  } finally {
    unmount();
  }
};

describe("Popconfirm with a keyboard", () => {
  test("is named by its question, takes the focus, keeps Tab inside, and Escape hands the focus back", async () => {
    const onConfirm = mock(() => undefined);
    await shown(
      <Popconfirm title="Remove it?" description="It cannot be undone." onConfirm={onConfirm}>
        <button type="button">Remove</button>
      </Popconfirm>,
      async () => {
        const trigger = byRole("button", "Remove");
        await press(trigger, "Enter");
        const panel = byRole("dialog", "Remove it?");
        expect(descriptionOf(panel)).toBe("It cannot be undone.");
        expect(document.activeElement).toBe(panel);
        const [first, last] = allByRole("button", panel);
        await press(last, "Tab");
        expect(document.activeElement).toBe(first);
        await press(first, "Escape");
        expect(allByRole("dialog")).toHaveLength(0);
        expect(document.activeElement).toBe(trigger);
        expect(onConfirm).not.toHaveBeenCalled();
      },
    );
  });

  test("a trigger holding no control of its own is a button by itself", async () => {
    await shown(
      <Popconfirm title="Remove it?">
        <span>Remove</span>
      </Popconfirm>,
      async () => {
        await press(byRole("button", "Remove"), " ");
        byRole("dialog", "Remove it?");
      },
    );
  });
});

describe("Dropdown with a keyboard", () => {
  const content = ["Edit", "Copy", "Delete"].map((label) => (
    <li key={label}>
      <button type="button">{label}</button>
    </li>
  ));

  test("opened by a key it takes the focus, the arrows walk it, and Escape closes it onto its trigger", async () => {
    await shown(<Dropdown aria-label="More" value={<i />} content={content} />, async () => {
      const trigger = byRole("button", "More");
      await press(trigger, "Enter");
      const menu = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
      expect(menu?.contains(byRole("button", "Edit"))).toBe(true);
      const at = () => nameOf(document.activeElement ?? document.body);
      expect(at()).toBe("Edit");
      for (const [key, name] of [
        ["ArrowDown", "Copy"],
        ["End", "Delete"],
        ["ArrowDown", "Edit"],
        ["ArrowUp", "Delete"],
        ["Home", "Edit"],
      ]) {
        await press(document.activeElement, key);
        expect(at()).toBe(name);
      }
      await press(document.activeElement, "Escape");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
    });
  });

  test("an item picked by a key hands the focus back, and Escape over a modal closes the menu alone", async () => {
    const onCancel = mock(() => undefined);
    await shown(
      <Modal open title="Row" onCancel={onCancel}>
        <Dropdown value="More" content={content} />
      </Modal>,
      async () => {
        const trigger = byRole("button", "More");
        await press(trigger, "Enter");
        await press(document.activeElement, "Enter");
        expect(document.activeElement).toBe(trigger);
        await press(trigger, "Enter");
        await press(document.activeElement, "Escape");
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(onCancel).not.toHaveBeenCalled();
      },
    );
  });
});

describe("a dialog with a keyboard", () => {
  test("Tab goes round inside it, and the focus returns to what opened it", async () => {
    const Page = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Modal open={open} aria-label="Rename" onCancel={() => setOpen(false)}>
            <input autoFocus aria-label="Name" />
          </Modal>
        </>
      );
    };
    await shown(<Page />, async () => {
      const opener = byRole("button", "Open");
      await press(opener, "Enter");
      const dialog = byRole("dialog", "Rename");
      const close = byRole("button", "base.close");
      const field = byRole("textbox", "Name");
      expect(dialog.contains(document.activeElement)).toBe(true);
      await press(field, "Tab");
      expect(document.activeElement).toBe(close);
      await press(close, "Escape");
      expect(document.activeElement).toBe(opener);
    });
  });

  const Rows = ({ asks }: { asks: boolean }) => {
    const [rows, setRows] = useState(["one", "two", "three"]);
    const removed = (row: string) => () => setRows((was) => was.filter((one) => one !== row));
    return (
      <>
        <button type="button">Under</button>
        <Modal open aria-label="Rows">
          {rows.map((row) =>
            asks ? (
              <Popconfirm key={row} title={`Remove ${row}?`} onConfirm={removed(row)}>
                <button type="button">{row}</button>
              </Popconfirm>
            ) : (
              <button key={row} type="button" onClick={removed(row)}>
                {row}
              </button>
            ),
          )}
        </Modal>
      </>
    );
  };
  const tabbed = async (shiftKey = false) => {
    const at = document.activeElement ?? document.body;
    await act(async () => {
      at.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
    });
    return nameOf(document.activeElement ?? document.body);
  };

  test("Tab after the focused row is removed goes on from its place, and never to the page under the dialog", async () => {
    await shown(<Rows asks={false} />, async () => {
      await press(byRole("button", "two"), "Enter");
      expect(document.activeElement).toBe(document.body);
      expect(await tabbed()).toBe("three");
      await press(byRole("button", "three"), "Enter");
      expect(await tabbed()).toBe("base.close");
      await press(byRole("button", "one"), "Enter");
      expect(await tabbed(true)).toBe("base.close");
    });
    expect(await tabbed()).toBe(nameOf(document.body));
  });

  test("a question about a row that goes with it hands the focus to the dialog the row was in", async () => {
    await shown(<Rows asks />, async () => {
      await press(byRole("button", "two"), "Enter");
      await press(byRole("button", "base.ok"), "Enter");
      expect(allByRole("button").map(nameOf)).not.toContain("two");
      expect(document.activeElement).toBe(byRole("dialog", "Rows"));
    });
  });

  test("in Safari, whose Tab goes past buttons, it stops at each of them and stays inside", async () => {
    const vendor = Object.getOwnPropertyDescriptor(navigator, "vendor");
    Object.defineProperty(navigator, "vendor", { value: "Apple Computer, Inc.", configurable: true });
    try {
      await shown(
        <Modal open title="Edit" action={<button type="button">Save</button>}>
          <input aria-label="Name" />
          <input aria-label="Note" />
          <a href="/help">Help</a>
        </Modal>,
        async () => {
          const field = byRole("textbox", "Name");
          field.focus();
          const seen: (string | null)[] = [];
          for (let i = 0; i < 5; i += 1) {
            const at = document.activeElement;
            await press(at, "Tab");
            const now = document.activeElement;
            seen.push(now === at ? "left to Safari" : nameOf(now as Element));
            if (now === at) byRole("textbox", at === field ? "Note" : "Name").focus();
          }
          expect(seen).toEqual(["left to Safari", "Help", "Save", "base.close", "left to Safari"]);
        },
      );
    } finally {
      if (vendor) Object.defineProperty(navigator, "vendor", vendor);
      else Reflect.deleteProperty(navigator, "vendor");
    }
  });

  test("a group of radios is one stop, so Tab out of its picked one at the end goes round", async () => {
    await shown(
      <Modal open title="Size">
        <input aria-label="Name" />
        <input type="radio" name="size" aria-label="Small" defaultChecked />
        <input type="radio" name="size" aria-label="Large" />
      </Modal>,
      async () => {
        const small = byRole("radio", "Small");
        small.focus();
        await press(small, "Tab");
        expect(document.activeElement).toBe(byRole("button", "base.close"));
      },
    );
  });

  test("a Tab that picks an input method's candidate is left to it", async () => {
    await shown(
      <Modal open title="Edit">
        <input aria-label="Name" />
      </Modal>,
      async () => {
        const field = byRole("textbox", "Name");
        const isTaken = (isComposing: boolean) => {
          const event = new KeyboardEvent("keydown", { key: "Tab", isComposing, bubbles: true, cancelable: true });
          act(() => {
            field.focus();
            field.dispatchEvent(event);
          });
          return event.defaultPrevented;
        };
        expect(isTaken(true)).toBe(false);
        expect(isTaken(false)).toBe(true);
      },
    );
  });

  test("opened out of a field, it is no part of the field: what it holds keeps its own name", async () => {
    await shown(
      <Field label="owner">
        <Modal open title="Pick">
          <Input placeholder="Search" value="" />
        </Modal>
      </Field>,
      async () => {
        byRole("textbox", "Search");
      },
    );
  });

  test("Dialog.Trigger around plain text opens with a key", async () => {
    await shown(
      <Dialog>
        <Dialog.Trigger>Details</Dialog.Trigger>
        <Dialog.Modal aria-label="Details of it">body</Dialog.Modal>
      </Dialog>,
      async () => {
        await press(byRole("button", "Details"), "Enter");
        byRole("dialog", "Details of it");
      },
    );
  });

  test("a sheet is a named dialog while it is open, and none while it is parked", async () => {
    const Page = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <BottomSheet type="full" open={open} aria-label="Filter" onCancel={() => setOpen(false)}>
            <button type="button">Apply</button>
          </BottomSheet>
        </>
      );
    };
    await shown(<Page />, async () => {
      expect(allByRole("dialog")).toHaveLength(0);
      const opener = byRole("button", "Open");
      await press(opener, "Enter");
      const sheet = byRole("dialog", "Filter");
      expect(document.activeElement).toBe(sheet);
      byRole("button", "base.close", sheet);
      await press(sheet, "Escape");
      expect(allByRole("dialog")).toHaveLength(0);
      expect(document.activeElement).toBe(opener);
    });
  });

  test("a sheet opens with a key from a trigger of plain text, and closes with one from a bare icon", async () => {
    await shown(
      <BottomSheet type="full" trigger={<span>Filter</span>} close={<i>x</i>} aria-label="Filter">
        body
      </BottomSheet>,
      async () => {
        const trigger = byRole("button", "Filter");
        expect(trigger.classList.contains("contents")).toBe(false);
        await press(trigger, "Enter");
        const sheet = byRole("dialog", "Filter");
        await press(byRole("button", "base.close", sheet), " ");
        expect(allByRole("dialog")).toHaveLength(0);
      },
    );
  });

  test("an open drawer is a named dialog that keeps Tab inside", async () => {
    await shown(
      <>
        <Sider>
          <button type="button">Orders</button>
        </Sider>
        <button type="button">Under the drawer</button>
      </>,
      async () => {
        await press(byRole("button", "base.openMenu"), "Enter");
        const drawer = byRole("dialog", "base.menu");
        await press(byRole("button", "Orders"), "Tab");
        expect(document.activeElement).toBe(byRole("button", "base.closeMenu", drawer));
        await press(document.activeElement, "Escape");
        expect(allByRole("dialog")).toHaveLength(0);
      },
    );
  });

  test("an open drawer keeps the page behind it still, until it closes or the window grows past it", async () => {
    await shown(
      <Sider>
        <button type="button">Orders</button>
      </Sider>,
      async () => {
        await press(byRole("button", "base.openMenu"), "Enter");
        expect(document.body.style.overflow).toBe("hidden");
        await press(byRole("button", "Orders"), "Escape");
        expect(document.body.style.overflow).toBe("");

        await press(byRole("button", "base.openMenu"), "Enter");
        const drawer = byRole("dialog", "base.menu");
        let isDrawn = true;
        Object.assign(drawer, { checkVisibility: () => isDrawn });
        window.dispatchEvent(new Event("resize"));
        await frames();
        expect(document.body.style.overflow).toBe("hidden");
        isDrawn = false;
        window.dispatchEvent(new Event("resize"));
        await frames();
        expect(allByRole("dialog")).toHaveLength(0);
        expect(document.body.style.overflow).toBe("");
      },
    );
  });

  test("a sheet keeps a pull down from reloading the page, and gives the page its own way back", async () => {
    const pull = () => document.documentElement.style.getPropertyValue("overscroll-behavior-y");
    document.documentElement.style.setProperty("overscroll-behavior-y", "contain");
    await shown(
      <BottomSheet type="half" trigger={<button type="button">Filter</button>}>
        <button type="button">Newest</button>
      </BottomSheet>,
      async () => {
        await press(byRole("button", "Filter"), "Enter");
        expect(pull()).toBe("none");
        await press(byRole("button", "Newest"), "Escape");
        expect(pull()).toBe("contain");
      },
    );
    document.documentElement.style.removeProperty("overscroll-behavior-y");
  });
});
