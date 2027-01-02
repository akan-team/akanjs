import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { hydrating, renderOnServer } from "./hydration.fixture";
import { l, setTestEnv } from "./testHelpers.fixture";

let Field: typeof import("./Field").Field;
let DatePicker: typeof import("./DatePicker").DatePicker;
let dayjs: typeof import("akanjs/base").dayjs;

beforeAll(async () => {
  setTestEnv("datehydrationtest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ dayjs } = await import("akanjs/base"));
  ({ DatePicker } = await import("./DatePicker"));
  ({ Field } = await import("./Field"));
});

const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
});

/** The fields of `node`, drawn by a server in UTC and opened in Seoul. */
const openedInSeoul = async (node: ReactNode) => {
  process.env.TZ = "Etc/UTC";
  const html = await renderOnServer(node);
  process.env.TZ = "Asia/Seoul";
  const { container, errors, root } = await hydrating(html, node);
  const fields = [...container.querySelectorAll("input")].map(({ value, min, max }) => ({ value, min, max }));
  await act(async () => root.unmount());
  container.remove();
  return { fields, errors };
};

describe("a date field a server in another zone has drawn", () => {
  const ignore = () => undefined;

  test("limits a date by the visitor's clock", async () => {
    const [min, value, max] = ["2027-01-04T16:00Z", "2027-01-05T16:00Z", "2027-01-06T16:00Z"].map((at) => dayjs(at));
    const { fields, errors } = await openedInSeoul(
      <>
        <Field.Date value={value} min={min} max={max} onChange={ignore} />
        <DatePicker value={value} min={min} max={max} onChange={ignore} />
        <Field.DateRange from={value} to={max} min={min} max={max} onChangeFrom={ignore} onChangeTo={ignore} />
        <DatePicker.RangePicker value={[min, max]} onChange={ignore} />
      </>,
    );
    expect(fields).toEqual([
      { value: "2027-01-06", min: "2027-01-05", max: "2027-01-07" },
      { value: "2027-01-06", min: "2027-01-05", max: "2027-01-07" },
      { value: "2027-01-06", min: "2027-01-05", max: "2027-01-07" },
      { value: "2027-01-07", min: "2027-01-05", max: "2027-01-07" },
      { value: "2027-01-05", min: "", max: "2027-01-07" },
      { value: "2027-01-07", min: "2027-01-05", max: "9999-12-31" },
    ]);
    expect(errors).toEqual([]);
  });

  test("limits a date with its time, and shows a time alone, by the visitor's clock", async () => {
    const [min, value, max] = ["2027-01-05T10:00Z", "2027-01-05T10:30Z", "2027-01-05T18:00Z"].map((at) => dayjs(at));
    const { fields, errors } = await openedInSeoul(
      <>
        <Field.Date showTime value={value} min={min} max={max} onChange={ignore} />
        <DatePicker showTime value={value} min={min} onChange={ignore} />
        <DatePicker.TimePicker value={value} onChange={ignore} />
      </>,
    );
    expect(fields).toEqual([
      { value: "2027-01-05T19:30", min: "2027-01-05T19:00", max: "2027-01-06T03:00" },
      { value: "2027-01-05T19:30", min: "2027-01-05T19:00", max: "9999-12-31T23:59" },
      { value: "19:30", min: "", max: "" },
    ]);
    expect(errors).toEqual([]);
  });
});
