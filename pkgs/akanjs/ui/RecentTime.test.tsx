import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { act, type ReactNode } from "react";
import { hydrating, renderOnServer } from "./hydration.fixture";
import { mount, setTestEnv } from "./testHelpers.fixture";

let RecentTime: typeof import("./RecentTime").RecentTime;
let RecentTimeText: typeof import("./RecentTimeText").RecentTimeText;
let dayjs: typeof import("akanjs/base").dayjs;
let lang = "en";

beforeAll(async () => {
  setTestEnv("recenttimetest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang, l: Object.assign((key: string) => key, { _: (key: string) => key }) }),
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ RecentTime } = await import("./RecentTime"));
  ({ RecentTimeText } = await import("./RecentTimeText"));
  ({ dayjs } = await import("akanjs/base"));
});

const render = (node: ReactNode) => {
  const { container, unmount } = mount(node);
  return {
    text: () => container.textContent ?? "",
    // The tooltip's bubble opens on the overlay layer, so the component's own text is the label alone.
    label: () => container.textContent ?? "",
    unmount,
  };
};

describe("RecentTime", () => {
  test("renders nothing for a null date and --:-- for epoch placeholders", () => {
    const empty = render(<RecentTime date={null} />);
    expect(empty.text()).toBe("");
    empty.unmount();
    const epoch = render(<RecentTime date={dayjs(0)} />);
    expect(epoch.text()).toBe("--:--");
    epoch.unmount();
  });

  test("relative auto uses calendar phrasing (yesterday / 어제)", () => {
    lang = "en";
    const en = render(<RecentTime date={dayjs().subtract(1, "day")} relative="auto" />);
    expect(en.label()).toBe("yesterday");
    en.unmount();
    lang = "ko";
    const ko = render(<RecentTime date={dayjs().subtract(1, "day")} relative="auto" />);
    expect(ko.label()).toBe("어제");
    ko.unmount();
    lang = "en";
  });

  test("relative always uses numeric phrasing (1 day ago / 1일 전)", () => {
    lang = "en";
    const en = render(<RecentTime date={dayjs().subtract(1, "day")} relative="always" />);
    expect(en.label()).toBe("1 day ago");
    en.unmount();
    lang = "ko";
    const ko = render(<RecentTime date={dayjs().subtract(1, "day")} relative="always" />);
    expect(ko.label()).toBe("1일 전");
    ko.unmount();
    lang = "en";
  });

  test("default relative keeps the dayjs fromNow phrasing", () => {
    lang = "en";
    const view = render(<RecentTime date={dayjs().subtract(1, "day")} />);
    expect(view.label()).toBe("a day ago");
    view.unmount();
  });

  test("a relative function replaces the label and receives the resolved unit", () => {
    const date = dayjs().subtract(1, "day");
    let unit = "";
    let count = 0;
    const view = render(
      <RecentTime
        date={date}
        relative={(relative) => {
          unit = relative.unit;
          count = relative.count;
          return `${Math.abs(relative.count)}일전`;
        }}
      />,
    );
    expect(view.label()).toBe("1일전");
    expect(unit).toBe("day");
    expect(count).toBe(-1);
    view.unmount();
  });
});

describe("RecentTime over a server's text", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  test("hydrates without an error, then shows the visitor's own time", async () => {
    const at = new Date("2026-12-24T15:42:00Z");
    const time = <RecentTime date={at} breakUnit="second" format="full" className="when" />;
    process.env.TZ = "Etc/UTC";
    const html = await renderOnServer(time);
    expect(html).toContain("26-12-24 15:42");

    process.env.TZ = "Asia/Seoul";
    const { container, errors, root } = await hydrating(html, time);
    expect(errors).toEqual([]);
    expect(container.textContent).toBe("26-12-25 00:42");
    expect(container.querySelectorAll(".when")).toHaveLength(1);
    await act(async () => root.unmount());
    container.remove();
  });

  test("puts nothing into the future on a device whose clock is behind", () => {
    const serverNow = Date.now() + 60_000;
    const view = render(<RecentTimeText at={serverNow - 2000} drawnAt={serverNow} lang="en" relative="fromNow" />);
    expect(view.label()).toBe("a few seconds ago");
    view.unmount();
  });
});

describe("RecentTime left on the screen", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test("goes on counting, by the second under a minute", () => {
    jest.useFakeTimers();
    const seconds = render(<RecentTime date={dayjs()} relative="always" />);
    const minutes = render(<RecentTime date={dayjs().subtract(3, "minute")} />);
    expect(minutes.label()).toBe("3 minutes ago");

    act(() => void jest.advanceTimersByTime(5000));
    expect(seconds.label()).toBe("5 seconds ago");
    act(() => void jest.advanceTimersByTime(120_000));
    expect(seconds.label()).toBe("2 minutes ago");
    expect(minutes.label()).toBe("5 minutes ago");
    seconds.unmount();
    minutes.unmount();
    expect(jest.getTimerCount()).toBe(0);
  });
});
