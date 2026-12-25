import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { byRole, l, mountAsync, pressKey, setTestEnv } from "../testHelpers.fixture";

let Modal: typeof import("../Modal").Modal;

beforeAll(async () => {
  setTestEnv("modalheldtest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ Modal } = await import("../Modal"));
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const drawn = () => document.querySelector<HTMLElement>('[role="dialog"]');
const backdrop = () => {
  const root = drawn()?.parentElement;
  if (!root) throw new Error("the modal is not drawn");
  return root;
};
const escape = async () => {
  act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await settle();
};
const shown = async (node: ReactNode, check: () => Promise<void>) => {
  const { unmount } = await mountAsync(node);
  try {
    await settle();
    await check();
  } finally {
    unmount();
  }
};

interface HeldPageProps {
  refuses?: () => boolean;
}
const HeldPage = ({ refuses = () => false }: HeldPageProps) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal
        open={open}
        title="Upload"
        onCancel={() => {
          if (!refuses()) setOpen(false);
        }}
      >
        <input aria-label="Name" />
      </Modal>
    </>
  );
};

describe("a modal its parent holds open", () => {
  test("stays while the parent refuses to close it, and closes and opens again once it agrees", async () => {
    let isSaving = true;
    await shown(<HeldPage refuses={() => isSaving} />, async () => {
      const open = async () => {
        pressKey(byRole("button", "Open"), "Enter");
        await settle();
      };
      await open();
      await escape();
      expect(drawn()).not.toBeNull();
      act(() => byRole("button", "base.close").click());
      await settle();
      expect(drawn()).not.toBeNull();

      isSaving = false;
      await escape();
      expect(drawn()).toBeNull();
      await open();
      expect(drawn()).not.toBeNull();
    });
  });

  test("closes itself where the parent cannot hear of it, or opened it from its own trigger", async () => {
    await shown(
      <Modal open title="Notice">
        read me
      </Modal>,
      async () => {
        expect(drawn()).not.toBeNull();
        await escape();
        expect(drawn()).toBeNull();
      },
    );
    const onCancel = mock(() => undefined);
    await shown(
      <Modal open={false} title="Filter" trigger={<button type="button">Filter</button>} onCancel={onCancel}>
        choose
      </Modal>,
      async () => {
        act(() => byRole("button", "Filter").click());
        await settle();
        expect(drawn()).not.toBeNull();
        await escape();
        expect(drawn()).toBeNull();
        expect(onCancel).toHaveBeenCalledTimes(1);
      },
    );
  });
});

describe("a press on a modal's backdrop", () => {
  const press = async (from: Element, to: Element) => {
    act(() => {
      from.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      to.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      // The browser sends the click to the nearest element that holds both ends.
      backdrop().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await settle();
  };

  test("closes only when it began there: text selected in a field and let go outside keeps the dialog", async () => {
    await shown(<HeldPage />, async () => {
      pressKey(byRole("button", "Open"), "Enter");
      await settle();
      await press(byRole("textbox", "Name"), backdrop());
      expect(drawn()).not.toBeNull();
      await press(backdrop(), backdrop());
      expect(drawn()).toBeNull();
    });
  });
});
