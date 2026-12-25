import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { NumberProps as InputNumberProps } from "../Input";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let Field: typeof import("./index").Field;
let Input: typeof import("../Input").Input;
let lang = "en";

beforeAll(async () => {
  setTestEnv("fieldnumbertest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang, l }), fetch: { sortKeyMap: new Map() } } as never);
  ({ Field } = await import("./index"));
  ({ Input } = await import("../Input"));
});

const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

const hands = (container: HTMLElement, index = 0) => {
  const input = container.querySelectorAll("input")[index];
  if (!input) throw new Error("no control rendered");
  act(() => input.focus());
  const write = (text: string) => {
    setNative?.call(input, text);
    //? React listens for `input` only where the document has `oninput`; happy-dom's has none, so it reads at a key up.
    act(() => {
      for (const type of ["input", "keyup"]) input.dispatchEvent(new Event(type, { bubbles: true }));
    });
  };
  return {
    input,
    write,
    type: (keys: string) => {
      for (const key of keys) write(`${input.value}${key}`);
    },
    press: (key: string) =>
      act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))),
    leave: () => act(() => input.blur()),
    message: () => container.querySelector('[aria-live="polite"]')?.textContent ?? "",
  };
};

type FieldProps = Partial<Parameters<typeof Field.Number>[0]>;
const open = (props: FieldProps = {}, start: number | null = null) => {
  const held: { value: number | null; set: (value: number | null) => void } = { value: start, set: () => undefined };
  const Form = () => {
    const [value, setValue] = useState(start);
    held.value = value;
    held.set = setValue;
    return <Field.Number {...props} value={value} onChange={setValue} />;
  };
  const { container, unmount } = mount(<Form />);
  return { held, ...hands(container), unmount };
};

const typed = (keys: string, props?: FieldProps) => {
  const { held, input, type, leave, message, unmount } = open(props);
  type(keys);
  const during = held.value;
  const text = input.value;
  leave();
  const after = { during, text, held: held.value, left: input.value, message: message() };
  unmount();
  return after;
};

describe("Field.Number holds the number its text says", () => {
  test("typed key by key", () => {
    expect(typed("-5")).toEqual({ during: -5, text: "-5", held: -5, left: "-5", message: "" });
    expect(typed("1,000")).toEqual({ during: 1000, text: "1,000", held: 1000, left: "1000", message: "" });
    expect(typed("-0.05")).toMatchObject({ during: -0.05, text: "-0.05", held: -0.05 });
    expect(typed("1.50")).toMatchObject({ during: 1.5, text: "1.50", left: "1.5" });
    expect(typed("１２")).toMatchObject({ during: 12, text: "１２", left: "12" });
    expect(typed("−３．５")).toMatchObject({ during: -3.5, left: "-3.5" });
  });

  test("and none, with a word about it, where the text is no number", () => {
    for (const text of ["12ab", "1.2.3", "-", ".", "1,00", "1,0000", "1.5,000,000", "12-3", "1,5", "010 1234 5678"]) {
      const { during, held, left, message } = typed(text, { nullable: true });
      expect([text, during, held, left, message]).toEqual([
        text,
        Number.NaN,
        Number.NaN,
        text,
        "base.invalidValueError",
      ]);
    }
  });

  test("pasted or filled in whole, in the notation of either the page or the browser", () => {
    const readings: [string, number][] = [
      ["1,234.5", 1234.5],
      ["1.234,5", 1234.5],
      ["1 234 567", 1234567],
      ["1\u202f234,5", 1234.5],
      ["1'234.50", 1234.5],
      ["12,34,567", 1234567],
      [" 42 ", 42],
      ["1e-7", 1e-7],
      [".5", 0.5],
    ];
    for (const [text, number] of readings) {
      const { held, write, unmount } = open();
      write(text);
      expect([text, held.value]).toEqual([text, number]);
      unmount();
    }
  });

  test("with a decimal comma where the page or the browser writes one", () => {
    try {
      lang = "de";
      expect(typed("1,5")).toMatchObject({ during: 1.5, text: "1,5", left: "1,5" });
      expect(typed("1.000")).toMatchObject({ during: 1000, left: "1000" });
      expect(typed("1,234")).toMatchObject({ during: 1.234, left: "1,234" });
      const { input, unmount } = open({}, 1234.5);
      expect(input.value).toBe("1234,5");
      unmount();
    } finally {
      lang = "en";
    }
    const language = Object.getOwnPropertyDescriptor(navigator, "language");
    Object.defineProperty(navigator, "language", { value: "de-DE", configurable: true });
    try {
      expect(typed("1,5")).toMatchObject({ during: 1.5, left: "1.5", message: "" });
      expect(typed("0,125")).toMatchObject({ during: 0.125, left: "0.125" });
    } finally {
      if (language) Object.defineProperty(navigator, "language", language);
      else Reflect.deleteProperty(navigator, "language");
    }
  });
});

describe("Field.Number emptied", () => {
  test("holds no number: `null` when nullable, else one that a form is not saved with", () => {
    for (const [nullable, none] of [
      [true, null],
      [false, Number.NaN],
    ] as const) {
      const { held, input, write, press, leave, unmount } = open({ nullable }, 7);
      write("");
      expect(held.value).toBe(none);
      press("Enter");
      press("Escape");
      leave();
      expect([held.value, input.value]).toEqual([none, ""]);
      unmount();
    }
  });

  test("and Enter in one that was never filled in writes nothing", () => {
    const { held, press, unmount } = open({ nullable: true });
    press("Enter");
    expect(held.value).toBeNull();
    unmount();
  });
});

describe("Field.Number leaves the text under the hands alone", () => {
  test("until the person leaves, also when `transform` makes another number of it", () => {
    const { held, input, type, leave, unmount } = open({ transform: (value) => Math.max(10, Math.round(value)) });
    type("25.4");
    expect([input.value, held.value]).toEqual(["25.4", 25]);
    leave();
    expect(input.value).toBe("25");
    unmount();
  });

  test("but a number from anywhere else replaces it", () => {
    const { held, input, type, unmount } = open({ nullable: true });
    type("1.");
    act(() => held.set(3));
    expect(input.value).toBe("3");
    type("x");
    act(() => held.set(null));
    expect(input.value).toBe("");
    unmount();
  });

  test("Enter shows what the parent holds then: one that adds the number and empties the field adds it once", () => {
    const added: number[] = [];
    const Adder = () => {
      const [value, setValue] = useState<number | null>(null);
      const onPressEnter = (number: number) => {
        added.push(number);
        setValue(null);
      };
      return <Input.Number nullable max={10} value={value} onChange={setValue} onPressEnter={onPressEnter} />;
    };
    const { container, unmount } = mount(<Adder />);
    const { input, type, press } = hands(container);
    for (const keys of ["5", "50"]) {
      type(keys);
      press("Enter");
      expect(input.value).toBe("");
      press("Enter");
    }
    expect(added).toEqual([5, 10]);
    unmount();
  });

  test("Enter and Escape hand the bound to the form too, not to the screen alone", () => {
    for (const key of ["Enter", "Escape"]) {
      const { held, input, type, press, unmount } = open({ max: 100 });
      type("500");
      press(key);
      expect([key, input.value, held.value]).toEqual([key, "100", 100]);
      unmount();
    }
  });
});

describe("Input.Number with a formatter", () => {
  const openFormatted = (props: Partial<InputNumberProps>) => {
    const held: { value: number | null } = { value: null };
    const Form = () => {
      const [value, setValue] = useState<number | null>(null);
      held.value = value;
      return <Input.Number {...props} value={value} onChange={setValue} />;
    };
    const { container, unmount } = mount(<Form />);
    return { held, ...hands(container), unmount };
  };
  const formatter = (text: string) => text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  test("reads back what the formatter drew, with a parser or without one", () => {
    for (const parser of [undefined, (text: string) => text.replaceAll(",", "")]) {
      const { held, input, type, press, unmount } = openFormatted({ formatter, parser });
      type("-12345");
      expect([input.value, held.value]).toEqual(["-12,345", -12345]);
      press("Enter");
      expect([input.value, held.value]).toEqual(["-12,345", -12345]);
      unmount();
    }
  });

  test("takes full-width digits", () => {
    const { held, input, type, unmount } = openFormatted({ formatter });
    type("１２３４");
    expect([input.value, held.value]).toEqual(["1,234", 1234]);
    unmount();
  });
});

describe("Field.DoubleNumber", () => {
  test("empties one end without writing a number there", () => {
    const writes: [number, number][] = [];
    const { container, unmount } = mount(
      <Field.DoubleNumber value={[3, 5]} onChange={(value: [number, number]) => void writes.push(value)} />,
    );
    for (const index of [0, 1]) hands(container, index).write("");
    expect(writes).toEqual([
      [Number.NaN, 5],
      [3, Number.NaN],
    ]);
    unmount();
  });
});
