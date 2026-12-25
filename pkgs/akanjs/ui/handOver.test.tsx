import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { byRole, l, mountAsync, nameOf, pressKey, setTestEnv } from "./testHelpers.fixture";

let Modal: typeof import("./Modal").Modal;
let BottomSheet: typeof import("./BottomSheet").BottomSheet;
let Popconfirm: typeof import("./Popconfirm").Popconfirm;
let Dropdown: typeof import("./Dropdown").Dropdown;

beforeAll(async () => {
  setTestEnv("handovertest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ Modal } = await import("./Modal"));
  ({ BottomSheet } = await import("./BottomSheet"));
  ({ Popconfirm } = await import("./Popconfirm"));
  ({ Dropdown } = await import("./Dropdown"));
});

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
afterEach(() => unmount());

type Kind = "dialog" | "sheet";
interface SurfaceProps {
  kind: Kind;
  open: boolean;
  name: string;
  children: ReactNode;
}
const Surface = ({ kind, open, name, children }: SurfaceProps) =>
  kind === "dialog" ? (
    <Modal open={open} aria-label={name} onCancel={() => undefined}>
      {children}
    </Modal>
  ) : (
    <BottomSheet type="full" open={open} aria-label={name}>
      {children}
    </BottomSheet>
  );

interface WalkProps {
  kinds: Kind[];
  isTyped?: boolean;
}
/** Each surface hands over to the next in one update; the last one closes. */
const Walk = ({ kinds, isTyped }: WalkProps) => {
  const [step, setStep] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setStep(1)}>
        Start
      </button>
      {kinds.map((kind, idx) => (
        <Surface key={idx} kind={kind} open={step === idx + 1} name={`Step ${idx + 1}`}>
          {isTyped ? <input autoFocus={step === idx + 1} aria-label={`Field ${idx + 1}`} /> : null}
          <button type="button" onClick={() => setStep(idx + 1 < kinds.length ? idx + 2 : 0)}>
            {`Next ${idx + 1}`}
          </button>
        </Surface>
      ))}
    </>
  );
};

const walks: Kind[][] = [
  ["dialog", "dialog"],
  ["sheet", "sheet"],
  ["dialog", "sheet"],
  ["sheet", "dialog"],
  ["dialog", "sheet", "dialog"],
];

describe("a surface that hands over to the next", () => {
  test.each(walks.map((kinds) => [kinds.join(", "), kinds] as const))(
    "%s: the focus ends where the first was opened from",
    async (_name, kinds) => {
      await draw(<Walk kinds={kinds} />);
      await press("Start");
      for (const idx of kinds.keys()) {
        expect(at()).toBe(`Step ${idx + 1}`);
        await press(`Next ${idx + 1}`);
      }
      expect(at()).toBe("Start");
    },
  );

  test("a field of the next one that takes the focus keeps it, and is not left on the way", async () => {
    await draw(<Walk kinds={["dialog", "dialog"]} isTyped />);
    await press("Start");
    const left: string[] = [];
    document.addEventListener("focusout", ({ target }) => void left.push(nameOf(target as Element)));
    await press("Next 1");
    expect([at(), left.includes("Field 2")]).toEqual(["Field 2", false]);
    await press("Next 2");
    expect(at()).toBe("Start");
  });

  test("so does one that closes only after the next is open, and a question asked before it", async () => {
    const Page = () => {
      const [open, setOpen] = useState<string[]>([]);
      return (
        <>
          <Popconfirm title="Sure?" okText="Yes" onConfirm={() => setOpen(["first"])}>
            <button type="button">Ask</button>
          </Popconfirm>
          <Modal open={open.includes("first")} aria-label="First">
            <button type="button" onClick={() => setOpen(["first", "second"])}>
              More
            </button>
          </Modal>
          <Modal open={open.includes("second")} aria-label="Second">
            <button type="button" onClick={() => setOpen(["second"])}>
              Only this
            </button>
            <button type="button" onClick={() => setOpen([])}>
              Done
            </button>
          </Modal>
        </>
      );
    };
    await draw(<Page />);
    for (const name of ["Ask", "Yes", "More", "Only this"]) await press(name);
    expect(at()).toBe("Only this");
    await press("Done");
    expect(at()).toBe("Ask");
  });

  test.each(["dialog", "sheet"] as const)(
    "a menu over a %s that closes it leaves the focus nowhere else",
    async (kind) => {
      const Page = () => {
        const [open, setOpen] = useState(false);
        const discard = (
          <button type="button" onClick={() => setOpen(false)}>
            Discard
          </button>
        );
        return (
          <>
            <button type="button" onClick={() => setOpen(true)}>
              Write
            </button>
            <Surface kind={kind} open={open} name="Letter">
              <Dropdown value="Menu" content={discard} />
            </Surface>
          </>
        );
      };
      await draw(<Page />);
      for (const name of ["Write", "Menu"]) await press(name);
      const item = byRole("button", "Discard");
      act(() => {
        item.focus();
        item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      });
      await frames();
      expect(at()).toBe("Write");
    },
  );
});
