import "../../test/registerDom";
import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mount, setTestEnv } from "../testHelpers.fixture";

let Back: typeof import("./Action").Back;
let Close: typeof import("./Action").Close;
let Lang: typeof import("./Action").Lang;
const calls: string[] = [];
let canGoBack = true;

beforeAll(async () => {
  setTestEnv("linkactiontest");
  const { router } = await import("akanjs/client");
  router.init({
    type: "csr",
    lang: "en",
    router: {
      push: (href) => void calls.push(`push ${href}`),
      replace: (href) => void calls.push(`replace ${href}`),
      back: () => void calls.push("back"),
      refresh: () => undefined,
      canGoBack: () => canGoBack,
    },
  });
  ({ Back, Close, Lang } = await import("./Action"));
});

describe("Link.Back", () => {
  test("is one button, with or without a fallback, and goes back while there is history", async () => {
    const plain = mount(<Back className="text-4xl">back</Back>);
    const withFallback = mount(<Back fallback="/home">back</Back>);
    const plainButton = plain.container.querySelector("button");
    const fallbackButton = withFallback.container.querySelector("button");

    expect(plainButton?.getAttribute("type")).toBe("button");
    expect(plainButton?.className).toContain("text-4xl");
    expect(fallbackButton?.getAttribute("type")).toBe("button");
    calls.length = 0;
    plainButton?.click();
    fallbackButton?.click();
    expect(calls).toEqual(["back", "back"]);

    canGoBack = false;
    calls.length = 0;
    fallbackButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["replace /en/home"]);
    plain.unmount();
    withFallback.unmount();
  });
});

describe("Link.Lang and Link.Close", () => {
  test("are reached and pressed by the keyboard, once for each press", async () => {
    const close = spyOn(window, "close").mockImplementation(() => void calls.push("close"));
    const { container, unmount } = mount(
      <>
        <Lang lang="ko">한국어</Lang>
        <Close>
          close <button type="button">inner</button>
        </Close>
      </>,
    );
    const press = async (target: Element | null | undefined, key: string, repeat = false) => {
      calls.length = 0;
      const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
      target?.dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return [calls.map((call) => call.split(" ")[0]), event.defaultPrevented];
    };
    const [lang, shut] = container.querySelectorAll<HTMLElement>('[role="button"]');

    expect([lang?.tabIndex, shut?.tabIndex]).toEqual([0, 0]);
    expect(await press(lang, "Enter")).toEqual([["replace"], true]);
    expect(await press(lang, " ")).toEqual([["replace"], true]);
    expect(await press(lang, " ", true)).toEqual([[], true]);
    expect(await press(lang, "a")).toEqual([[], false]);
    expect(await press(shut, "Enter")).toEqual([["close"], true]);
    expect(await press(container.querySelector("button"), "Enter")).toEqual([[], false]);
    unmount();
    close.mockRestore();
  });
});
