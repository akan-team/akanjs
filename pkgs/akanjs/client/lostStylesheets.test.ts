import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { watchStylesheets } from "./lostStylesheets";

const second = 1_000;
const { happyDOM } = window as unknown as {
  happyDOM: { setURL: (url: string) => void; settings: Record<string, boolean> };
};
happyDOM.setURL("http://localhost/");
happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;

describe("a stylesheet that failed", () => {
  let isServed = true;
  let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
  let quiet: { mockRestore: () => void }[] = [];
  let listened: ReturnType<typeof spyOn<Document, "addEventListener">>;

  beforeEach(() => {
    jest.useFakeTimers();
    isServed = true;
    network = spyOn(globalThis, "fetch").mockImplementation((async () => {
      if (isServed) return new Response("body{}");
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    quiet = [spyOn(Math, "random").mockReturnValue(0), spyOn(document, "readyState", "get").mockReturnValue("loading")];
    listened = spyOn(document, "addEventListener");
  });
  afterEach(() => {
    document.head.replaceChildren();
    for (const args of listened.mock.calls) document.removeEventListener(...args);
    listened.mockRestore();
    for (const spy of quiet) spy.mockRestore();
    network.mockRestore();
    jest.useRealTimers();
  });

  /** A link in the head, and how often it is put there anew: each time has a browser ask for the file. */
  const linkOf = (href: string, rules: number | "refused" = 0) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.setAttribute("href", href);
    const sheet = {
      get cssRules() {
        if (rules === "refused") throw new DOMException("Not allowed", "SecurityError");
        return { length: rules };
      },
    };
    Object.defineProperty(link, "sheet", { value: sheet });
    document.head.append(link);
    return { link, asked: spyOn(link, "after").mockImplementation(() => undefined) };
  };
  const fail = (link: HTMLLinkElement) => link.dispatchEvent(new Event("error"));
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  test("is asked for again after a growing wait and as the line comes back, until it is there", async () => {
    watchStylesheets();
    const { link, asked } = linkOf("/_akan/styles/a.css");
    isServed = false;
    fail(link);
    await pass(second);
    expect(String(network.mock.calls[0]?.[0])).toBe("http://localhost/_akan/styles/a.css");
    await pass(second);
    expect(network).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();

    isServed = true;
    window.dispatchEvent(new Event("online"));
    await pass(0);
    expect(asked.mock.calls).toEqual([[link]]);

    link.dispatchEvent(new Event("load"));
    window.dispatchEvent(new Event("online"));
    await pass(60 * second);
    expect(network).toHaveBeenCalledTimes(2);
  });

  test("is found once the document has loaded where it failed before the page's first script", async () => {
    const [empty, refused, whole] = [
      linkOf("/_akan/styles/b.css"),
      linkOf("/_akan/styles/c.css", "refused"),
      linkOf("/_akan/styles/d.css", 3),
    ];
    watchStylesheets();
    await pass(60 * second);
    expect(empty.asked).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    await pass(second);
    expect([empty, refused, whole].map(({ asked }) => asked.mock.calls.length)).toEqual([1, 1, 0]);
  });

  test("is left alone where it is not of this build or the page took it away", async () => {
    watchStylesheets();
    const others = [linkOf("https://fonts.test/_akan/a.css"), linkOf("/theme.css"), linkOf("/_akan/styles/e.css")];
    for (const { link } of others) fail(link);
    others[2]?.link.remove();
    await pass(60 * second);
    expect(others.map(({ asked }) => asked.mock.calls.length)).toEqual([0, 0, 0]);
  });
});
