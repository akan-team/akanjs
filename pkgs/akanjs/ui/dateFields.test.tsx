import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Dayjs } from "akanjs/base";
import { act, type ReactNode, useState } from "react";
import { l, mount, setTestEnv } from "./testHelpers.fixture";

let Field: typeof import("./Field").Field;
let DatePicker: typeof import("./DatePicker").DatePicker;
let dayjs: typeof import("akanjs/base").dayjs;
let unsetDate: Dayjs;
const warnings: string[] = [];

beforeAll(async () => {
  setTestEnv("datefieldstest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map() },
    msg: { warning: (key: string) => void warnings.push(key) },
  } as never);
  ({ dayjs } = await import("akanjs/base"));
  ({ unsetDate } = await import("akanjs/constant"));
  ({ DatePicker } = await import("./DatePicker"));
  ({ Field } = await import("./Field"));
});
beforeEach(() => {
  warnings.length = 0;
});

interface Held {
  value: Dayjs | null;
  onChange: (value: Dayjs | null) => void;
}
const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

const open = (draw: (held: Held) => ReactNode, start: string | null = "2026-03-15") => {
  const writes: (string | null)[] = [];
  let held = start;
  const Form = () => {
    const [value, setValue] = useState<Dayjs | null>(start ? dayjs(start) : null);
    held = value?.format("YYYY-MM-DD") ?? null;
    const onChange = (next: Dayjs | null) => {
      writes.push(next?.format("YYYY-MM-DD") ?? null);
      setValue(next);
    };
    return draw({ value, onChange });
  };
  const { container, unmount } = mount(<Form />);
  const input = container.querySelector("input");
  if (!input) throw new Error("no control rendered");
  act(() => input.focus());
  let badInput = false;
  Object.defineProperty(input, "validity", { get: () => ({ badInput }) });
  /** What the browser reports after each key; "half" is a date with a part missing. */
  const report = (...texts: string[]) => {
    for (const text of texts) {
      badInput = text === "half";
      setNative?.call(input, badInput ? "" : text);
      //? React listens for `input` only where the document has `oninput`; happy-dom's has none, so it reads at a key up.
      act(() => {
        for (const type of ["input", "keyup"]) input.dispatchEvent(new Event(type, { bubbles: true }));
      });
    }
  };
  const press = (key: string) =>
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  return {
    input,
    writes,
    held: () => held,
    report,
    press,
    type: (...texts: string[]) => {
      press("2");
      report(...texts);
    },
    leave: () => act(() => input.blur()),
    unmount,
  };
};

const fields: [string, (held: Held) => ReactNode][] = [
  ["Field.Date", (held) => <Field.Date nullable {...held} />],
  ["DatePicker", (held) => <DatePicker {...held} />],
];

test.each(fields)("%s is as wide as its place on an iPhone, which a look of the system's own is not", (_name, draw) => {
  const { input, unmount } = open(draw);
  expect(input.className.split(" ")).toContain("appearance-none");
  unmount();
});

describe.each(fields)("%s under the keys", (_name, draw) => {
  test("reports a year once it has its four digits, and leaves the text to the browser until then", () => {
    const { input, writes, type, leave, unmount } = open(draw);
    for (const text of ["0002-03-15", "0020-03-15", "0202-03-15"]) {
      type(text);
      expect([input.value, writes]).toEqual([text, []]);
    }
    type("2027-03-15");
    leave();
    expect([input.value, writes, warnings]).toEqual(["2027-03-15", ["2027-03-15"], []]);
    unmount();
  });

  test("lets a part be cleared and typed again", () => {
    const { input, writes, type, leave, unmount } = open(draw);
    type("half", "2026-01-15", "2026-12-15");
    leave();
    expect([input.value, writes, warnings]).toEqual(["2026-12-15", ["2026-01-15", "2026-12-15"], []]);
    unmount();
  });

  test("takes the date it held back, and says so, when the person leaves one half typed", () => {
    for (const left of ["half", "0020-03-15"]) {
      const { input, writes, type, leave, unmount } = open(draw);
      type(left);
      leave();
      expect([left, input.value, writes, warnings.splice(0)]).toEqual([
        left,
        "2026-03-15",
        [],
        ["base.selectDateError"],
      ]);
      unmount();
    }
  });

  test("holds none once it is emptied", () => {
    const { input, held, type, leave, unmount } = open(draw);
    type("half", "");
    leave();
    expect([input.value, held(), warnings]).toEqual(["", null, []]);
    unmount();
  });
});

describe("a date outside the bounds", () => {
  const bounded: [string, (held: Held) => ReactNode][] = [
    ["Field.Date", (held) => <Field.Date min={dayjs("2026-03-02")} max={dayjs("2026-03-20")} {...held} />],
    ["DatePicker", (held) => <DatePicker min={dayjs("2026-03-02")} max={dayjs("2026-03-20")} {...held} />],
  ];
  test.each(bounded)("is refused by %s, along with the one it was on the way", (_name, draw) => {
    const { input, held, type, leave, unmount } = open(draw);
    type("2026-03-02");
    expect(held()).toBe("2026-03-02");
    type("2026-03-28");
    expect([input.value, held(), warnings]).toEqual(["2026-03-28", "2026-03-15", []]);
    leave();
    expect([input.value, held(), warnings]).toEqual(["2026-03-15", "2026-03-15", ["base.selectDateError"]]);
    unmount();
  });

  test("is refused at Enter as well, before a form around it is sent", () => {
    const { input, held, type, press, unmount } = open((held) => <DatePicker max={dayjs("2026-03-20")} {...held} />);
    type("2026-03-28");
    press("Enter");
    expect([input.value, held(), warnings]).toEqual(["2026-03-15", "2026-03-15", ["base.selectDateError"]]);
    unmount();
  });

  test("still moves the start of a range past its end, which is moved next", () => {
    const ranges: unknown[] = [];
    const { type, leave, unmount } = open(({ value }) => (
      <DatePicker.RangePicker
        value={[value, dayjs("2026-03-31")]}
        onChange={(range) => void ranges.push(range.map((day) => day?.format("MM-DD") ?? null))}
      />
    ));
    type("2026-09-05");
    type("half", "");
    leave();
    expect(ranges).toEqual([
      ["09-05", "03-31"],
      [null, "03-31"],
    ]);
    unmount();
  });
});

describe("a date picked in the calendar", () => {
  test("shows what the parent makes of it at once: another date, or none taken", () => {
    const monthly = open(({ value, onChange }) => (
      <DatePicker value={value} onChange={(day) => onChange(day?.startOf("month") ?? null)} />
    ));
    monthly.report("2026-05-20");
    expect([monthly.input.value, monthly.held()]).toEqual(["2026-05-01", "2026-05-01"]);
    monthly.unmount();

    const refusing = open(({ value }) => <DatePicker value={value} onChange={() => undefined} />);
    refusing.report("2026-05-20");
    expect(refusing.input.value).toBe("2026-03-15");
    refusing.unmount();
  });
});

describe("a required Field.Date", () => {
  test("cannot be emptied: it takes the date it held back", () => {
    const { input, writes, report, unmount } = open((held) => <Field.Date {...held} />);
    report("");
    expect([input.value, writes, warnings]).toEqual(["2026-03-15", [], ["base.selectDateError"]]);
    unmount();
  });
});

describe("DatePicker's defaultValue", () => {
  test("is sent once, however often the parent renders, and gives way to a pick and to a value", () => {
    let renders = 0;
    const draw = (held: Held) => {
      renders += 1;
      if (renders > 50) throw new Error("renders without end");
      return <DatePicker {...held} defaultValue={dayjs("2026-01-01").add(renders, "second")} />;
    };
    const empty = open(draw, null);
    expect([empty.held(), empty.writes]).toEqual(["2026-01-01", ["2026-01-01"]]);
    empty.type("2026-02-02");
    expect(empty.held()).toBe("2026-02-02");
    empty.type("");
    expect(empty.held()).toBeNull();
    empty.unmount();

    const filled = open(draw);
    expect([filled.held(), filled.writes]).toEqual(["2026-03-15", []]);
    filled.unmount();
  });
});

describe("the date a required field starts with", () => {
  const nothing = () => undefined;
  const drawn: [string, () => ReactNode, number][] = [
    ["Field.Date", () => <Field.Date value={unsetDate} onChange={nothing} />, 1],
    ["Field.Date with the time", () => <Field.Date showTime value={unsetDate} onChange={nothing} />, 1],
    [
      "Field.DateRange",
      () => <Field.DateRange from={unsetDate} to={unsetDate} onChangeFrom={nothing} onChangeTo={nothing} />,
      2,
    ],
    ["DatePicker", () => <DatePicker value={unsetDate} onChange={nothing} />, 1],
    ["DatePicker.RangePicker", () => <DatePicker.RangePicker value={[unsetDate, unsetDate]} onChange={nothing} />, 2],
    ["DatePicker.TimePicker", () => <DatePicker.TimePicker value={unsetDate} onChange={nothing} />, 1],
  ];
  test.each(drawn)("is an empty %s, with no bound taken from it", (_name, draw, fields) => {
    const { container, unmount } = mount(draw());
    const inputs = [...container.querySelectorAll("input")];
    expect(inputs.map(({ value }) => value)).toEqual(Array(fields).fill(""));
    expect(inputs.map((input) => input.getAttribute("min"))).toEqual(Array(fields).fill(null));
    expect(inputs.filter((input) => /^19(69|70)/.test(input.getAttribute("max") ?? ""))).toEqual([]);
    unmount();
  });

  test("hands the page the words Safari shows in place of today, other ones for an optional field", () => {
    const { container, unmount } = mount(
      <>
        <Field.Date value={unsetDate} onChange={nothing} />
        <Field.Date nullable value={null} onChange={nothing} />
        <Field.Date value={dayjs("2026-03-15")} onChange={nothing} />
        <DatePicker.TimePicker value={unsetDate} onChange={nothing} />
      </>,
    );
    const words = [...container.querySelectorAll("input")].map((input) => input.getAttribute("data-date-placeholder"));
    unmount();
    expect(words).toEqual(["base.selectDateError", "base.noSelection", null, null]);
  });

  test("leaves those words the room of the empty date, by the name a Mac has for it and by an iPhone's", async () => {
    const styles = await Bun.file(new URL("./styles.css", import.meta.url)).text();
    const hidden = styles.matchAll(/input\[data-date-placeholder\]:not\(:focus\)::([\w-]+) \{\s*display: none;/g);
    expect([...hidden].map(([, part]) => part)).toEqual(["-webkit-datetime-edit", "-webkit-date-and-time-value"]);
  });

  test("gives way to the date `defaultValue` names, and to now at the other end of a range", () => {
    const writes: (string | null | undefined)[][] = [];
    const written = (...days: (Dayjs | null)[]) => void writes.push(days.map((day) => day?.format("YYYY-MM-DD")));
    mount(<DatePicker value={unsetDate} defaultValue={dayjs("2026-05-01")} onChange={written} />).unmount();
    const { type, unmount } = open(() => (
      <DatePicker.RangePicker value={[unsetDate, unsetDate]} onChange={(range) => written(...range)} />
    ));
    type("2026-03-20");
    expect(writes).toEqual([["2026-05-01"], ["2026-03-20", dayjs().format("YYYY-MM-DD")]]);
    unmount();
  });

  test("makes no whole range of the one end that is chosen", () => {
    const ranges: unknown[] = [];
    const { type, unmount } = open(() => (
      <Field.DateRange
        from={unsetDate}
        to={unsetDate}
        onChangeFrom={nothing}
        onChangeTo={nothing}
        onChange={(...range) => void ranges.push(range)}
      />
    ));
    type("2026-03-20");
    expect(ranges).toEqual([]);
    unmount();
  });

  test("comes back when the day chosen instead is refused, and a time is one of today", () => {
    const writes: Dayjs[] = [];
    const Picker = () => {
      const [value, setValue] = useState<Dayjs>(unsetDate);
      const onChange = (next: Dayjs) => {
        writes.push(next);
        setValue(next);
      };
      return <Field.Date value={value} max={dayjs("2026-03-20")} onChange={onChange} />;
    };
    const day = open(() => <Picker />);
    day.type("2026-03-02");
    day.type("2026-03-28");
    day.leave();
    expect([day.input.value, writes.at(-1)?.isSame(unsetDate)]).toEqual(["", true]);
    day.unmount();

    const time = open(() => <DatePicker.TimePicker value={unsetDate} onChange={(next) => void writes.push(next)} />);
    time.type("14:37");
    expect(writes.at(-1)?.format("YYYY-MM-DD HH:mm")).toBe(`${dayjs().format("YYYY-MM-DD")} 14:37`);
    time.unmount();
  });
});
