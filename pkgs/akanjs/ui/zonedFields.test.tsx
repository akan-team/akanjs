import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Dayjs } from "akanjs/base";
import { act, type ReactNode, useState } from "react";
import { hydrating, renderOnServer } from "./hydration.fixture";
import { l, mount, setTestEnv } from "./testHelpers.fixture";

let Field: typeof import("./Field").Field;
let DatePicker: typeof import("./DatePicker").DatePicker;
let RecentTime: typeof import("./RecentTime").RecentTime;
let dayjs: typeof import("akanjs/base").dayjs;
const warnings: string[] = [];

beforeAll(async () => {
  setTestEnv("zonedfieldstest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map() },
    msg: { warning: (key: string) => void warnings.push(key) },
  } as never);
  ({ dayjs } = await import("akanjs/base"));
  ({ DatePicker } = await import("./DatePicker"));
  ({ Field } = await import("./Field"));
  ({ RecentTime } = await import("./RecentTime"));
});

const own = process.env.TZ;
beforeEach(() => {
  warnings.length = 0;
});
afterEach(() => {
  process.env.TZ = own;
});

interface Held {
  value: Dayjs | null;
  onChange: (value: Dayjs | null) => void;
}
const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;

const open = (draw: (held: Held) => ReactNode, start: string | null) => {
  let held: Dayjs | null = null;
  const Form = () => {
    const [value, setValue] = useState<Dayjs | null>(start ? dayjs(start) : null);
    held = value;
    return draw({ value, onChange: setValue });
  };
  const { container, unmount } = mount(<Form />);
  const input = container.querySelector("input");
  if (!input) throw new Error("no control rendered");
  act(() => input.focus());
  const pick = (text: string) => {
    setNative?.call(input, text);
    act(() => {
      for (const type of ["input", "keyup"]) input.dispatchEvent(new Event(type, { bubbles: true }));
    });
  };
  return {
    input,
    held: () => held?.toISOString() ?? null,
    pick,
    type: (...texts: string[]) => {
      act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true })));
      for (const text of texts) pick(text);
    },
    leave: () => act(() => input.blur()),
    unmount,
  };
};

const visitors = ["Etc/UTC", "Asia/Seoul", "America/New_York", "Africa/Cairo"];
const fields: [string, (zone: string) => (held: Held) => ReactNode][] = [
  ["Field.Date", (timeZone) => (held) => <Field.Date nullable showTime timeZone={timeZone} {...held} />],
  ["DatePicker", (timeZone) => (held) => <DatePicker showTime timeZone={timeZone} {...held} />],
];

describe.each(fields)("%s by the clock of a place", (_name, drawIn) => {
  test.each([
    ["Asia/Seoul", "2027-03-28T02:30", "2027-03-27T17:30:00.000Z"],
    ["Europe/Berlin", "2027-03-28T01:59", "2027-03-28T00:59:00.000Z"],
    ["Europe/Berlin", "2027-03-28T09:00", "2027-03-28T07:00:00.000Z"],
    ["Europe/Berlin", "2027-10-31T02:30", "2027-10-31T00:30:00.000Z"],
    ["Europe/Berlin", "2027-10-31T09:00", "2027-10-31T08:00:00.000Z"],
    ["America/New_York", "2027-03-14T09:00", "2027-03-14T13:00:00.000Z"],
    ["America/New_York", "2027-11-07T01:30", "2027-11-07T05:30:00.000Z"],
    ["Australia/Lord_Howe", "2027-04-04T01:45", "2027-04-03T14:45:00.000Z"],
    ["Australia/Lord_Howe", "2027-10-03T09:00", "2027-10-02T22:00:00.000Z"],
  ])("takes and shows a time there, wherever the visitor is: %s %s", (zone, text, moment) => {
    for (const visitor of visitors) {
      process.env.TZ = visitor;
      const picked = open(drawIn(zone), "2027-01-15T12:00:00Z");
      picked.pick(text);
      expect(picked.held()).toBe(moment);
      expect(picked.input.value).toBe(text);
      picked.unmount();
      const kept = open(drawIn(zone), JSON.parse(JSON.stringify(moment)) as string);
      expect(kept.input.value).toBe(text);
      kept.unmount();
    }
  });

  test("shows the time an hour that is skipped became, once the person leaves it", () => {
    process.env.TZ = "Asia/Seoul";
    const { input, held, type, leave, unmount } = open(drawIn("Europe/Berlin"), "2027-03-27T01:30:00Z");
    type("2027-03-28T02:30");
    expect(input.value).toBe("2027-03-28T02:30");
    leave();
    expect(held()).toBe("2027-03-28T01:30:00.000Z");
    expect(input.value).toBe("2027-03-28T03:30");
    unmount();
  });
});

describe("a date field by the clock of a place", () => {
  test("is the same markup on every machine, its bounds among them, and hydrates without an error", async () => {
    const [value, min, max] = ["2027-03-28T07:00:00Z", "2027-03-28T00:30:00Z", "2027-10-31T22:30:00Z"].map((at) =>
      dayjs(at),
    );
    const form = (
      <>
        <Field.Date showTime timeZone="Europe/Berlin" value={value} min={min} max={max} onChange={() => undefined} />
        <Field.DateRange
          timeZone="Europe/Berlin"
          from={min}
          to={max}
          onChangeFrom={() => undefined}
          onChangeTo={() => undefined}
        />
        <DatePicker.RangePicker showTime timeZone="Europe/Berlin" value={[min, max]} onChange={() => undefined} />
        <DatePicker.TimePicker timeZone="Europe/Berlin" value={value} onChange={() => undefined} />
      </>
    );
    const pages: string[] = [];
    for (const server of visitors) {
      process.env.TZ = server;
      pages.push(await renderOnServer(form));
    }
    expect(new Set(pages).size).toBe(1);
    process.env.TZ = "America/New_York";
    const { container, errors, root } = await hydrating(pages[0] ?? "", form);
    expect(errors).toEqual([]);
    const inputs = [...container.querySelectorAll("input")];
    expect(inputs.map((input) => input.value)).toEqual([
      "2027-03-28T09:00",
      "2027-03-28",
      "2027-10-31",
      "2027-03-28T01:30",
      "2027-10-31T23:30",
      "09:00",
    ]);
    expect([inputs[0]?.min, inputs[0]?.max]).toEqual(["2027-03-28T01:30", "2027-10-31T23:30"]);
    expect([inputs[3]?.max, inputs[4]?.min]).toEqual(["2027-10-31T23:30", "2027-03-28T01:30"]);
    await act(async () => root.unmount());
    container.remove();
  });

  test("refuses by that clock what lies outside its bounds, and a day the caller disallows", () => {
    for (const visitor of visitors) {
      process.env.TZ = visitor;
      warnings.length = 0;
      const { input, held, pick, unmount } = open(
        ({ value, onChange }) => (
          <DatePicker
            timeZone="Europe/Berlin"
            value={value}
            min={dayjs("2027-03-25T12:00:00Z")}
            disabledDate={(date) => date.day() === 0 || date.isSame(dayjs("2027-03-29T10:00:00Z"), "day")}
            onChange={onChange}
          />
        ),
        "2027-03-26T12:00:00Z",
      );
      for (const day of ["2027-03-24", "2027-03-28", "2027-03-29"]) pick(day);
      expect(warnings).toHaveLength(3);
      expect(input.value).toBe("2027-03-26");
      for (const [day, moment] of [
        ["2027-03-25", "2027-03-24T23:00:00.000Z"],
        ["2027-03-30", "2027-03-29T22:00:00.000Z"],
      ] as const) {
        pick(day);
        expect(held()).toBe(moment);
      }
      unmount();
    }
  });

  //? The clocks of Cairo skip the midnight of that day.
  test("cuts the day it asks about by that clock, not by the visitor's", () => {
    const last = dayjs("2027-04-29T22:30:00Z");
    for (const visitor of visitors) {
      process.env.TZ = visitor;
      const { held, pick, unmount } = open(
        ({ value, onChange }) => (
          <DatePicker
            timeZone="Europe/Berlin"
            value={value}
            disabledDate={(date) => date.isAfter(last, "day")}
            onChange={onChange}
          />
        ),
        "2027-04-20T12:00:00Z",
      );
      for (const day of ["2027-05-01", "2027-04-30"]) pick(day);
      expect(held()).toBe("2027-04-29T22:00:00.000Z");
      expect(warnings.splice(0)).toHaveLength(1);
      unmount();
    }
  });

  test("keeps the day it is there as a time alone is picked", () => {
    for (const visitor of visitors) {
      process.env.TZ = visitor;
      const { input, held, pick, unmount } = open(
        ({ value, onChange }) => <DatePicker.TimePicker timeZone="Asia/Seoul" value={value} onChange={onChange} />,
        "2027-03-27T16:00:00Z",
      );
      expect(input.value).toBe("01:00");
      pick("23:30");
      expect(held()).toBe("2027-03-28T14:30:00.000Z");
      unmount();
    }
  });

  test("is the visitor's own where a machine does not know the name, which it says once", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    process.env.TZ = "America/New_York";
    const { input, held, pick, unmount } = open(
      ({ value, onChange }) => <DatePicker showTime timeZone="Nowhere/Town" value={value} onChange={onChange} />,
      "2027-01-15T12:00:00Z",
    );
    expect(input.value).toBe("2027-01-15T07:00");
    pick("2027-01-15T08:00");
    expect(held()).toBe("2027-01-15T13:00:00.000Z");
    unmount();
    const warned = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('"Nowhere/Town"');
  });
});

describe("RecentTime by the clock of a place", () => {
  const textOf = (node: ReactNode) => {
    const { container, unmount } = mount(node);
    const text = container.textContent;
    unmount();
    return text;
  };

  test("writes the date it is there", () => {
    const at = new Date("2026-12-31T23:30:00Z");
    for (const visitor of visitors) {
      process.env.TZ = visitor;
      const inBerlin = { date: at, breakUnit: "second", timeZone: "Europe/Berlin" } as const;
      expect(textOf(<RecentTime {...inBerlin} format="full" />)).toBe("27-01-01 00:30");
      expect(textOf(<RecentTime {...inBerlin} timeZone="America/New_York" format="full" />)).toBe("26-12-31 18:30");
    }
  });
});
