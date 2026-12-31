import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import { idOf, jwtOf, refused, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, screenOf, besideOf, open, elapse, close, setAuth, resetAuth } = {} as StackedUnits;
beforeAll(async () => {
  ({ lab, screenOf, besideOf, open, elapse, close, setAuth, resetAuth } = await stackedUnits());
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

/** Tells of the end of the list on page `a` a frame after it is watched, as a browser does of one in sight. */
class EndInSight {
  readonly #ends = new Set<Element>();
  readonly #tell: IntersectionObserverCallback;
  constructor(tell: IntersectionObserverCallback) {
    this.#tell = tell;
  }
  observe(end: Element) {
    this.#ends.add(end);
    setTimeout(() => {
      if (!this.#ends.has(end) || !end.closest('main[data-page="a"]')) return;
      this.#tell([{ isIntersecting: true, target: end } as never], this as never);
    }, 16);
  }
  unobserve(end: Element) {
    this.#ends.delete(end);
  }
  disconnect() {
    this.#ends.clear();
  }
}

describe("a page on its way in, whose layout draws the list of the page in front, is given up", () => {
  const push = async (isLive = false) => {
    lab.db = { p1: rowsOf("A1", "A2", "A3", "A4", "A5") };
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1"], { limit: 2 }), besideOf(slow, "p1", { limit: 2 })], isLive);
    await elapse(500);
    await app.push("/b");
    await elapse(300);
    expect([app.state().pending, app.on("a")]).toEqual(["/en/b", ["A1", "A2"]]);
    return app;
  };

  test("the page numbers of the page in front still turn it", async () => {
    const app = await push();
    await app.back();
    await elapse(1000);
    await app.pressIn("a", "3");
    await elapse(500);
    expect(app.on("a")).toEqual(["A5"]);
  });

  test("a live event told meanwhile is on the page in front", async () => {
    const app = await push(true);
    const light = { id: idOf("A1"), title: "Told" };
    await act(async () => lab.rooms.at(-1)?.tell({ op: "update", id: light.id, light }));
    await app.back();
    await elapse(1000);
    expect(app.on("a")).toEqual(["Told", "A2"]);
  });

  test("two lists of the page in front stand on the arguments they stood on", async () => {
    lab.db = { p1: rowsOf("One"), p2: rowsOf("Two"), p3: rowsOf("Three") };
    const slow = screenOf("b", [], { drawMs: 1500, transition: "none" });
    const app = open("/a", [screenOf("a", ["p1", "p3"]), besideOf(slow, "p2")]);
    await elapse(500);
    const before = app.on("a");
    await app.push("/b");
    await elapse(300);
    await app.back();
    await elapse(1000);
    expect(app.on("a")).toEqual(before);
  });
});

describe("a page drawn anew behind the one in front, on a phone", () => {
  const { userAgent } = navigator;
  const Observer = globalThis.IntersectionObserver;
  beforeAll(() => {
    Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
    globalThis.IntersectionObserver = EndInSight as unknown as typeof IntersectionObserver;
  });
  afterAll(() => {
    Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
    globalThis.IntersectionObserver = Observer;
  });

  test("the end of its list loads nothing into the one in front", async () => {
    lab.db = { p1: rowsOf("A1", "A2", "A3", "A4", "A5"), p2: rowsOf("B1", "B2", "B3", "B4", "B5") };
    const plain = ["c", "d", "e", "f"].map((segment) => screenOf(segment, []));
    const app = open("/a", [screenOf("a", ["p1"], { limit: 2 }), screenOf("b", ["p2"], { limit: 2 }), ...plain]);
    await elapse(20);
    for (const segment of ["b", "c", "d", "e", "f"]) {
      await app.push(`/${segment}`);
      await elapse(1500);
    }
    for (let left = 4; left > 0; left -= 1) {
      await app.back();
      await elapse(1500);
    }
    expect(app.front()).toEqual([["b", "B1", "B2"]]);
  });
});

test.each([200, 800])(
  "a list refused as they sign out says nothing while its page slides out %d ms later",
  async (ms) => {
    lab.db = { p1: rowsOf("One"), p2: rowsOf("Two") };
    setAuth({ jwt: jwtOf("mina") });
    const app = open("/a", [screenOf("a", ["p1"]), screenOf("b", ["p2"]), screenOf("signin", [])]);
    await elapse(900);
    await app.push("/b");
    await elapse(1500);
    lab.readMs = 700;
    await app.back();
    await elapse(500);
    lab.readMs = 20;
    lab.fails.push(refused());
    await act(async () => resetAuth());
    await elapse(ms);
    await app.push("/signin");
    const said: string[] = [];
    for (let waited = 0; waited < 600; waited += 20) {
      await elapse(20);
      if (app.on("a").join().includes("base.loadFailed")) said.push(`${waited} ${app.state().phase}`);
    }
    expect(said).toEqual([]);
  },
);
