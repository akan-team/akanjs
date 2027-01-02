import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { type EnumInstance, enumOf } from "akanjs/base";
import { act, type ReactNode, useCallback, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { allByRole, byRole, mountAsync, setTestEnv, waitFor } from "./testHelpers.fixture";

let Select: typeof import("./Select").Select;
let Modal: typeof import("./Modal").Modal;

beforeAll(async () => {
  setTestEnv("selecttest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({
      path: "/",
      lang: "en",
      l: Object.assign((key: string) => key, {
        _: (key: string) => (key === "selectTestShade.warm" ? "Warm Tone" : key),
      }),
    }),
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ Select } = await import("./Select"));
  ({ Modal } = await import("./Modal"));
});

/** Renders with `document` taken away, which is the only difference the server render actually sees. */
const renderServer = async (node: ReactNode) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  Reflect.deleteProperty(globalThis, "document");
  try {
    return await new Response(await renderToReadableStream(node)).text();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "document", descriptor);
  }
};

const hydrate = async (node: ReactNode) => {
  const html = await renderServer(node);
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = html;
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | null = null;
  await act(async () => {
    root = hydrateRoot(container, node, {
      onRecoverableError: (error) => {
        errors.push(error);
      },
    });
  });
  return {
    container,
    errors,
    unmount: () => {
      act(() => root?.unmount());
      container.remove();
    },
  };
};

const field = () => <Select<"a" | "b"> value="a" options={["a", "b"]} onChange={() => undefined} />;

// Newest direct child of body: a panel leaked by a crashed earlier test would otherwise shadow this one.
const panelOf = () => [...document.body.querySelectorAll(":scope > [data-open]")].at(-1);

const rowsOf = () => [...(panelOf()?.querySelectorAll(":scope > .group") ?? [])];

const click = async (el: Element | undefined) => {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

/** Dismissal listens on mousedown, which is what a click outside has to be to reach it. */
const clickOutside = async () => {
  await act(async () => {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
};

const triggerOf = (container: HTMLElement) => container.querySelector("div[data-dropdown-keep-open]") as HTMLElement;
const comboboxOf = (container: HTMLElement) => container.querySelector("[role=combobox]") as HTMLElement;

/** The list with its rows in it, which a closed one does not have. */
const hydrateOpen = async (node: ReactNode) => {
  const view = await hydrate(node);
  await click(triggerOf(view.container));
  return view;
};

const press = async (container: HTMLElement, key: string) => {
  await act(async () => {
    triggerOf(container).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

/** Drives the search input through React's own handler, which a synthetic value assignment never reaches. */
const type = async (container: HTMLElement, value: string) => {
  const input = container.querySelector("input");
  const key = Object.keys(input ?? {}).find((name) => name.startsWith("__reactProps$"));
  const props = (input as unknown as { [key: string]: { onChange?: (event: unknown) => void } })[key ?? ""];
  await act(async () => props.onChange?.({ target: { value } }));
};

describe("Select", () => {
  test("hydrates an SSR render without a mismatch", async () => {
    const { errors, unmount } = await hydrate(field());
    expect(errors).toEqual([]);
    unmount();
  });

  test("mounts the options panel outside the field once the client has it", async () => {
    const { container, unmount } = await hydrate(field());
    const panel = [...document.body.querySelectorAll("[data-open]")].find((el) => !container.contains(el));
    expect(panel).toBeDefined();
    expect(panel?.parentElement).toBe(document.body);
    expect(panel?.getAttribute("data-open")).toBe("false");
    unmount();
  });
});

describe("Select options", () => {
  test("reads a label/value list whose first row carries a falsy value", async () => {
    const { unmount } = await hydrateOpen(
      <Select<"wide" | null>
        value="wide"
        options={[
          { label: "-", value: null },
          { label: "Wide", value: "wide" },
        ]}
        onChange={() => undefined}
      />,
    );
    expect(rowsOf().map((el) => el.textContent)).toEqual(["-", "Wide"]);
    unmount();
  });

  test("reads a label/value list whose first row carries a falsy label", async () => {
    const { unmount } = await hydrateOpen(
      <Select<"a" | "b">
        value="a"
        options={[
          { label: "", value: "a" },
          { label: "B", value: "b" },
        ]}
        onChange={() => undefined}
      />,
    );
    expect(rowsOf().map((el) => el.textContent)).toEqual(["", "B"]);
    unmount();
  });

  test("shows the label of a selected falsy value", async () => {
    const { container, unmount } = await hydrate(
      <Select<number>
        value={0}
        options={[
          { label: "Zero", value: 0 },
          { label: "One", value: 1 },
        ]}
        onChange={() => undefined}
      />,
    );
    expect(container.textContent).toContain("Zero");
    unmount();
  });

  test("takes the setter of a useState as it is, and refuses one of another type", async () => {
    type Kind = "a" | "b";
    const Page = () => {
      const [kind, setKind] = useState<Kind>("a");
      const [kinds, setKinds] = useState<Kind[]>([]);
      const [maybe, setMaybe] = useState<Kind | null>(null);
      return (
        <>
          <Select value={kind} options={["a", "b"]} onChange={setKind} />
          <Select multiple value={kinds} options={["a", "b"]} onChange={setKinds} />
          <Select nullable value={maybe} options={["a", "b"]} onChange={setMaybe} />
          <output>{kind}</output>
        </>
      );
    };
    const setCount = (value: number) => void value;
    // @ts-expect-error a setter of another type does not fit
    const wrong = <Select value={"a" as Kind} options={["a", "b"]} onChange={setCount} />;
    expect(wrong.props.value).toBe("a");

    const { container, unmount } = await hydrate(<Page />);
    await click(triggerOf(container));
    await click(document.body.querySelector(':scope > [data-open="true"] > .group:last-child > *') ?? undefined);
    expect(container.querySelector("output")?.textContent).toBe("b");
    unmount();
  });

  test("takes its type from a typed handler where the value has none, or a narrower one", () => {
    type Kind = "a" | "b";
    const options: Kind[] = ["a", "b"];
    const kind = options[0] as Kind;
    const given: unknown[] = [];
    const selects = (
      <>
        <Select value={undefined} options={options} onChange={(kind: Kind | undefined) => void given.push(kind)} />
        <Select value={null} options={options} onChange={(kind: Kind | null) => void given.push(kind)} />
        <Select value="a" options={options} onChange={(kind: Kind) => void given.push(kind)} />
        <Select value={1} options={[1, 2]} onChange={(count: number) => void given.push(count)} />
        <Select multiple value={[]} options={options} onChange={(kinds: Kind[]) => void given.push(kinds)} />
        <Select value={kind} options={options} onChange={(next, prev) => void given.push(next satisfies Kind, prev)} />
      </>
    );
    expect(selects.props.children).toHaveLength(6);
    const text = String(kind);
    // @ts-expect-error a handler of a narrower type does not fit
    const wrong = <Select value={text} options={["a", "z"]} onChange={(kind: Kind) => void given.push(kind)} />;
    expect(wrong.props.value).toBe("a");
  });

  test("takes the handler of a component that is generic itself", () => {
    interface PickerProps<T extends string> {
      value: T;
      options: T[];
      onPick: (value: T) => void;
    }
    const Picker = <T extends string>({ value, options, onPick }: PickerProps<T>) => (
      <Select value={value} options={options} onChange={(next) => onPick(next)} />
    );
    const DirectPicker = <T extends string>({ value, options, onPick }: PickerProps<T>) => (
      <Select value={value} options={options} onChange={onPick} />
    );
    expect([Picker, DirectPicker]).toHaveLength(2);
  });

  test("still reads a bare value list", async () => {
    const { unmount } = await hydrateOpen(field());
    expect(rowsOf().map((el) => el.textContent)).toEqual(["a", "b"]);
    unmount();
  });

  test("names an enum's values through its dictionary, and keeps a value it does not name", async () => {
    class Shade extends enumOf("selectTestShade", ["warm", "cool"] as const) {}
    const { unmount } = await hydrateOpen(
      <Select<"warm" | "cool"> value="warm" options={Shade} onChange={() => undefined} />,
    );
    expect(rowsOf().map((el) => el.textContent)).toEqual(["Warm Tone", "cool"]);
    unmount();
  });

  test("takes an enum class for a value that may be empty, and hands null on when it is cleared", async () => {
    class Shade extends enumOf("selectTestShade", ["warm", "cool"] as const) {}
    type Tone = Shade["value"];
    const Page = () => {
      const [tone, setTone] = useState<Tone | null>("warm");
      return (
        <>
          <Select nullable value={tone} options={Shade} onChange={setTone} />
          <output>{String(tone)}</output>
        </>
      );
    };
    const given: unknown[] = [];
    const empty = null as Tone | null;
    const missing = undefined as Tone | undefined;
    const selects = (
      <>
        <Select
          nullable
          value={empty}
          options={Shade}
          onChange={(tone) => void given.push(tone satisfies Tone | null)}
        />
        <Select nullable searchable value={empty} options={Shade} onChange={(tone) => void given.push(tone)} />
        <Select nullable value={missing} options={Shade} onChange={(tone: Tone | undefined) => void given.push(tone)} />
        <Select value={"warm" as Tone} options={Shade} onChange={(tone) => void given.push(tone satisfies Tone)} />
      </>
    );
    expect(selects.props.children).toHaveLength(4);
    class Size extends enumOf("selectTestSize", ["small", "large"] as const) {}
    // @ts-expect-error an enum of other values does not fit
    const wrong = <Select nullable value={empty} options={Size} onChange={() => undefined} />;
    expect(wrong.props.value).toBeNull();

    const { container, unmount } = await hydrate(<Page />);
    await click(triggerOf(container));
    await click(rowsOf()[0]?.firstElementChild ?? undefined);
    expect(container.querySelector("output")?.textContent).toBe("null");
    unmount();
  });

  test("takes the enum class a component that is generic itself was given", () => {
    interface PickerProps<T extends string> {
      value: T;
      options: EnumInstance<string, T>;
      onPick: (value: T) => void;
    }
    const Picker = <T extends string>({ value, options, onPick }: PickerProps<T>) => (
      <Select value={value} options={options} onChange={(next) => onPick(next)} />
    );
    expect(Picker).toBeFunction();
  });
});

describe("Select nullable", () => {
  test("clears the value from its own row", async () => {
    const writes: unknown[] = [];
    const { unmount } = await hydrateOpen(
      <Select<"wide" | "tall" | null>
        nullable
        value="wide"
        options={["wide", "tall"]}
        onChange={(value) => void writes.push(value)}
      />,
    );
    await click(rowsOf()[0]?.firstElementChild ?? undefined);
    expect(writes).toEqual([null]);
    unmount();
  });

  test("offers no such row when it is not nullable", async () => {
    const { unmount } = await hydrateOpen(field());
    expect(rowsOf()).toHaveLength(2);
    unmount();
  });
});

describe("Select value", () => {
  test("keeps the parent's value on screen when the parent refuses the change", async () => {
    const { container, unmount } = await hydrateOpen(
      <Select<"a" | "b"> value="a" options={["a", "b"]} onChange={() => undefined} />,
    );
    await click(rowsOf()[1]?.firstElementChild ?? undefined);
    expect(triggerOf(container).textContent).toContain("a");
    expect(triggerOf(container).textContent).not.toContain("b");
    unmount();
  });

  test("shows the placeholder while nothing is selected", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b" | null> value={null} placeholder="Pick one" options={["a", "b"]} onChange={() => undefined} />,
    );
    expect(triggerOf(container).textContent).toContain("Pick one");
    unmount();
  });

  test("renders the label it is given", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> label="Status" value="a" options={["a", "b"]} onChange={() => undefined} />,
    );
    expect(container.textContent).toContain("Status");
    unmount();
  });

  test("renders a selected value the options do not carry", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> value="a" options={["b"]} onChange={() => undefined} />,
    );
    expect(triggerOf(container).textContent).toContain("a");
    unmount();
  });

  test("renders a selected chip the options do not carry", async () => {
    const { container, unmount } = await hydrate(
      <Select<string, true> multiple value={["a"]} options={["b"]} onChange={() => undefined} />,
    );
    expect(triggerOf(container).textContent).toContain("a");
    unmount();
  });

  test("shows a spinner instead of the empty placeholder while the options load", async () => {
    const { unmount } = await hydrateOpen(
      <Select<"a" | null> loading value={null} options={[]} onChange={() => undefined} />,
    );
    expect(panelOf()?.textContent).not.toContain("base.noOptions");
    expect(panelOf()?.querySelectorAll("svg")).toHaveLength(1);
    unmount();
  });

  test("the arrow is centred on the box, whatever label stands above it", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> label="Status" value="a" options={["a", "b"]} onChange={() => undefined} />,
    );
    const placedIn = triggerOf(container).querySelector("svg.absolute")?.closest(".relative");
    expect(placedIn?.contains(triggerOf(container))).toBe(true);
    expect(placedIn?.textContent).not.toContain("Status");
    unmount();
  });

  test("offers the clear button only when it is nullable", async () => {
    const plain = await hydrate(field());
    expect(allByRole("button", plain.container)).toHaveLength(0);
    plain.unmount();
    const clearable = await hydrate(
      <Select<"a" | "b"> nullable value="a" options={["a", "b"]} onChange={() => undefined} />,
    );
    byRole("button", "base.clear", clearable.container);
    clearable.unmount();
  });
});

describe("Select search", () => {
  const searchable = (onChange: (value: string) => void = () => undefined) => (
    <Select<string, false, true>
      searchable
      value="alpha"
      options={[
        { label: "alpha", value: "alpha" },
        { label: "beta", value: "beta" },
      ]}
      onChange={onChange}
    />
  );

  test("keeps showing the selected value when the search filters it out", async () => {
    const { container, unmount } = await hydrateOpen(searchable());
    await type(container, "bet");
    expect(rowsOf().map((el) => el.textContent)).toEqual(["beta"]);
    expect(triggerOf(container).textContent).toContain("alpha");
    unmount();
  });

  test("a parent that renders again leaves the search and the highlighted option as they were", async () => {
    let renderAgain = () => undefined as void;
    const writes: string[] = [];
    const Parent = () => {
      const [count, setCount] = useState(0);
      renderAgain = () => setCount(count + 1);
      return searchable((value) => void writes.push(value));
    };
    const { container, unmount } = await mountAsync(<Parent />);
    await click(triggerOf(container));
    await type(container, "bet");
    await act(async () => renderAgain());
    expect(container.querySelector("input")?.value).toBe("bet");
    expect(rowsOf().map((el) => el.textContent)).toEqual(["beta"]);
    await press(container, "ArrowDown");
    await act(async () => renderAgain());
    await press(container, "Enter");
    expect(writes).toEqual(["beta"]);
    unmount();
  });

  test("drops the search when the panel closes", async () => {
    const { container, unmount } = await hydrate(searchable());
    await click(triggerOf(container));
    await type(container, "bet");
    expect(rowsOf()).toHaveLength(1);
    await clickOutside();
    expect(container.querySelector("input")?.value).toBe("");
    await click(triggerOf(container));
    expect(rowsOf()).toHaveLength(2);
    unmount();
  });
});

describe("Select keyboard", () => {
  test("opens, walks and commits an option without a pointer", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> value="a" options={["a", "b"]} onChange={(value) => void writes.push(value)} />,
    );
    await press(container, "ArrowDown");
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("true");
    await press(container, "ArrowDown");
    await press(container, "Enter");
    expect(writes).toEqual(["b"]);
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("false");
    unmount();
  });

  test("an Enter that only finishes a composition leaves the search open", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> value="a" options={["a", "b"]} onChange={() => undefined} />,
    );
    await press(container, "ArrowDown");
    await act(async () => {
      triggerOf(container).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }),
      );
    });
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("true");
    unmount();
  });

  test("the keys of an input method walk its candidates, not the list, and close nothing", async () => {
    const { container, unmount } = await hydrate(
      <Select<"a" | "b" | "c"> value="a" options={["a", "b", "c"]} onChange={() => undefined} />,
    );
    const hit = (key: string, { keyCode, ...init }: KeyboardEventInit) =>
      act(async () => {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
        if (keyCode) Object.defineProperty(event, "keyCode", { value: keyCode });
        triggerOf(container).dispatchEvent(event);
      });
    const at = () => panelOf()?.querySelector('[data-active="true"]')?.getAttribute("data-idx");
    await press(container, "ArrowDown");
    await press(container, "ArrowDown");
    expect(at()).toBe("1");
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Tab", "Escape"]) await hit(key, { isComposing: true });
    await hit("Escape", { keyCode: 229 });
    expect(at()).toBe("1");
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("true");
    // An arrow that ended a Korean syllable moves on too, and may come but once, after the composition.
    await hit("ArrowDown", { keyCode: 229 });
    expect(at()).toBe("2");
    unmount();
  });

  test("closes on Escape without choosing anything", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await hydrate(
      <Select<"a" | "b"> value="a" options={["a", "b"]} onChange={(value) => void writes.push(value)} />,
    );
    await press(container, "ArrowDown");
    await press(container, "Escape");
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("false");
    expect(writes).toEqual([]);
    unmount();
  });

  test("an Escape that closes the open list leaves the modal around it open", async () => {
    const onCancel = mock(() => undefined);
    const { unmount } = await mountAsync(
      <Modal open onCancel={onCancel}>
        {field()}
      </Modal>,
    );
    try {
      await press(document.body, "ArrowDown");
      await press(document.body, "Escape");
      expect(onCancel).not.toHaveBeenCalled();
      expect(comboboxOf(document.body).getAttribute("aria-expanded")).toBe("false");

      await press(document.body, "Escape");
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  test("stops at the ends of the list", async () => {
    const { container, unmount } = await hydrate(field());
    await press(container, "ArrowDown");
    await press(container, "ArrowUp");
    await press(container, "ArrowUp");
    expect(comboboxOf(container).getAttribute("aria-activedescendant")).toBe(
      rowsOf()[0]?.firstElementChild?.id ?? null,
    );
    unmount();
  });
});

describe("Select opened with a key", () => {
  const many = Array.from({ length: 30 }, (_, idx) => ({ label: `Country ${idx}`, value: `c${idx}` }));
  const activeOf = () => panelOf()?.querySelector('[data-active="true"]')?.textContent;
  const openMany = async (value: string | null, options = many) => {
    const writes: unknown[] = [];
    const { container, unmount } = await hydrate(
      <Select<string | null> nullable value={value} options={options} onChange={(next) => void writes.push(next)} />,
    );
    return { container, unmount, writes };
  };

  test("starts at the chosen row, so a second press leaves the value as it was", async () => {
    for (const key of ["Enter", " ", "ArrowDown", "ArrowUp"]) {
      const { container, writes, unmount } = await openMany("c15");
      await press(container, key);
      expect([key, activeOf()]).toEqual([key, "Country 15"]);
      await press(container, key.startsWith("Arrow") ? "Enter" : key);
      expect([writes, comboboxOf(container).getAttribute("aria-expanded")]).toEqual([[], "false"]);
      unmount();
    }
  });

  test("starts at the first option, past the row that clears, where the value is none of them", async () => {
    const { container, writes, unmount } = await openMany("gone");
    await press(container, "Enter");
    expect(activeOf()).toBe("Country 0");
    await press(container, "Enter");
    expect(writes).toEqual(["c0"]);
    unmount();
  });

  test("brings the chosen row into view, opened by a press too", async () => {
    const seen: (string | null)[] = [];
    const { scrollIntoView } = Element.prototype;
    Element.prototype.scrollIntoView = function () {
      seen.push(this.textContent);
    };
    try {
      const { container, unmount } = await openMany("c15");
      await click(triggerOf(container));
      expect(seen).toEqual(["Country 15"]);
      unmount();
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });

  test("an arrow draws the two rows it moves between, and a pick is made on what is chosen by then", async () => {
    let drawn: unknown[] = [];
    const Picked = () => {
      const [value, setValue] = useState<string[]>([]);
      const renderOption = useCallback((option: string) => {
        drawn.push(option);
        return option;
      }, []);
      return (
        <Select<string, true> multiple value={value} options={many} onChange={setValue} renderOption={renderOption} />
      );
    };
    const { container, unmount } = await hydrateOpen(<Picked />);
    await press(container, "ArrowDown");
    drawn = [];
    await press(container, "ArrowDown");
    expect(drawn).toEqual(["c0", "c1"]);
    drawn = [];
    await click(rowsOf()[4]?.firstElementChild ?? undefined);
    await click(rowsOf()[7]?.firstElementChild ?? undefined);
    expect(drawn.length).toBeLessThan(6);
    expect(rowsOf().flatMap((row, idx) => (row.querySelector('[aria-selected="true"]') ? [idx] : []))).toEqual([4, 7]);
    unmount();
  });

  test("goes to the option whose name is typed, and one letter again and again walks them", async () => {
    const { container, writes, unmount } = await openMany("c15");
    for (const key of "country 2") await press(container, key);
    expect(activeOf()).toBe("Country 20");
    await press(container, "Enter");
    expect(writes).toEqual(["c20"]);
    unmount();

    const fruits = ["Apple", "Banana", "Blueberry", "Cherry"].map((label) => ({ label, value: label }));
    const letters = await openMany(null, fruits);
    const walked: unknown[] = [];
    for (const key of ["b", "b", "b"]) {
      await press(letters.container, key);
      walked.push(activeOf());
    }
    expect(walked).toEqual(["Banana", "Blueberry", "Banana"]);
    letters.unmount();
  });

  test("takes none of several chosen values away", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await hydrate(
      <Select<string, true> multiple value={["b"]} options={["a", "b"]} onChange={(next) => void writes.push(next)} />,
    );
    await press(container, "Enter");
    await press(container, "Enter");
    expect(writes).toEqual([]);
    unmount();
  });

  test("a search of a nullable one goes to its first match, not to the row that clears", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await mountAsync(
      <Select<string | null, false, true>
        nullable
        searchable
        value="alpha"
        options={["alpha", "beta"]}
        onChange={(next) => void writes.push(next)}
      />,
    );
    await type(container, "bet");
    await press(container, "ArrowDown");
    await press(container, "Enter");
    expect(writes).toEqual(["beta"]);
    unmount();
  });
});

describe("Select searched by keyboard", () => {
  const activeOf = (container: HTMLElement) =>
    document.getElementById(comboboxOf(container).getAttribute("aria-activedescendant") ?? "")?.textContent;

  test("marks the first match, which Enter picks, and takes the first arrow for it and the next one on", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await mountAsync(
      <Select<string, false, true>
        searchable
        value="north"
        options={["north", "south", "southwest"]}
        onChange={(next) => void writes.push(next)}
      />,
    );
    await type(container, "SOU");
    expect(activeOf(container)).toBe("south");
    await press(container, "Enter");
    await type(container, "sou");
    await press(container, "ArrowDown");
    expect(activeOf(container)).toBe("south");
    await press(container, "ArrowDown");
    expect(activeOf(container)).toBe("southwest");
    await press(container, "Enter");
    expect(writes).toEqual(["south", "southwest"]);
    unmount();
  });

  test("marks the option that is named as typed before one that only holds the words", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await mountAsync(
      <Select<string, false, true>
        searchable
        nullable
        value=""
        options={["Equatorial Guinea", "Guinea", "Guinea-Bissau"]}
        onChange={(next) => void writes.push(next)}
      />,
    );
    await type(container, "guinea");
    expect(activeOf(container)).toBe("Guinea");
    await press(container, "Enter");
    await type(container, "guinea-");
    await press(container, "Enter");
    expect(writes).toEqual(["Guinea", "Guinea-Bissau"]);
    unmount();
  });

  test("picks nothing by a search without a match, and keeps what was typed", async () => {
    const writes: unknown[] = [];
    const { container, unmount } = await mountAsync(
      <Select<string, false, true>
        searchable
        value="north"
        options={["north", "south"]}
        onChange={(next) => void writes.push(next)}
        //? The app answers later: what is listed by now was not searched for.
        onSearch={() => undefined}
      />,
    );
    await type(container, "east");
    expect(activeOf(container)).toBeUndefined();
    await press(container, "Enter");
    expect(comboboxOf(container).getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("input")?.value).toBe("east");
    expect(writes).toEqual([]);
    unmount();
  });
});

describe("Select closed", () => {
  test("keeps no option in the page, before it is opened and once it has closed", async () => {
    const { container, unmount } = await hydrate(field());
    expect(panelOf()?.childElementCount).toBe(0);
    await click(triggerOf(container));
    expect(rowsOf()).toHaveLength(2);
    await press(container, "Escape");
    expect(rowsOf()).toHaveLength(2);
    await waitFor(() => !rowsOf().length);
    expect(panelOf()?.childElementCount).toBe(0);
    expect(comboboxOf(container).getAttribute("aria-controls")).toBe(panelOf()?.id ?? null);
    unmount();
  });
});

describe("Select aria", () => {
  test("names the panel it controls and marks the selected option", async () => {
    const { container, unmount } = await hydrateOpen(field());
    const trigger = triggerOf(container);
    expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(panelOf()?.getAttribute("role")).toBe("listbox");
    expect(panelOf()?.className).toContain("data-[open=true]:max-h-[min(270px,calc(100dvh-1rem))]");
    expect(trigger.getAttribute("aria-controls")).toBe(panelOf()?.id ?? null);
    expect(rowsOf().map((el) => el.firstElementChild?.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    unmount();
  });

  test("takes the closed panel out of the accessibility tree", async () => {
    const { container, unmount } = await hydrate(field());
    expect(panelOf()?.getAttribute("aria-hidden")).toBe("true");
    await press(container, "ArrowDown");
    expect(panelOf()?.getAttribute("aria-hidden")).toBe("false");
    unmount();
  });
});
