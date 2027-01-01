import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { Location } from "akanjs/client";
import { CsrPageReadiness } from "./csrPageReadiness";
import { FragmentLanding } from "./FragmentLanding";

const location = {
  ...{ href: "/room/a", hash: "", entryId: "landing-a" },
  pathRoute: { renderRootLayouts: [], renderLayouts: [], renderPage: { render: async () => null } },
} as unknown as Location;
const drawn = () => CsrPageReadiness.report("landing-a", "page", false);

describe("a page read again at the place it was left at", () => {
  let scroller: HTMLElement;
  let top = 0;
  /** How much longer its pictures have made the page, which no mutation tells of. */
  let pictures = 0;
  /** What `parts` more parts of the page do, each a thousand pixels long, once the observers have heard of them. */
  const grow = async (parts: number) => {
    for (let part = 0; part < parts; part += 1) scroller.appendChild(document.createElement("div"));
    await jest.advanceTimersByTimeAsync(1);
  };
  const start = (at: number) => FragmentLanding.start(location, () => scroller, at);
  beforeEach(() => {
    jest.useFakeTimers();
    [scroller, top, pictures] = [document.body.appendChild(document.createElement("div")), 0, 0];
    const furthest = () => scroller.children.length * 1000 + pictures;
    Object.defineProperties(scroller, {
      scrollHeight: { get: furthest },
      scrollTop: { get: () => top, set: (to: number) => (top = Math.min(to, furthest())) },
    });
  });
  afterEach(() => {
    FragmentLanding.end();
    CsrPageReadiness.drop("landing-a", "page");
    scroller.remove();
    jest.useRealTimers();
  });

  test("is taken there as late parts of it come, and stays where it is once it is there", async () => {
    await grow(1);
    drawn();
    start(3000);
    expect([top, FragmentLanding.isShort(location)]).toEqual([1000, true]);
    await grow(1);
    expect([top, FragmentLanding.isShort(location)]).toEqual([2000, true]);
    await grow(2);
    expect([top, FragmentLanding.isShort(location)]).toEqual([3000, false]);
    top = 500;
    await grow(1);
    expect(top).toBe(500);
  });

  test("is not taken for there by the length of the page it takes the place of", async () => {
    await grow(4);
    start(3000);
    expect([top, FragmentLanding.isShort(location)]).toEqual([3000, true]);
    scroller.replaceChildren();
    top = 0;
    await grow(1);
    drawn();
    expect(top).toBe(1000);
    await grow(2);
    expect([top, FragmentLanding.isShort(location)]).toEqual([3000, false]);
  });

  test.each([
    ["is taken there as its pictures come", null, 3000],
    ["is left at its end where a chat goes there as its pictures come", 5000, 5000],
    ["is left where the page goes as its pictures come", 400, 400],
  ])("%s", async (_, goesTo, ends) => {
    const resized: (() => void)[] = [];
    const sizes = spyOn(globalThis, "ResizeObserver").mockImplementation(((heard: () => void) => {
      resized.push(heard);
      return { observe: () => undefined, disconnect: () => undefined };
    }) as never);
    await grow(1);
    drawn();
    start(3000);
    pictures = 4000;
    if (goesTo !== null) {
      top = goesTo;
      scroller.dispatchEvent(new Event("scroll"));
    }
    for (const heard of resized) heard();
    expect([top, FragmentLanding.isShort(location)]).toEqual([ends, false]);
    sizes.mockRestore();
  });

  test("is taken there as late as in the fourth second", async () => {
    await grow(1);
    drawn();
    start(3000);
    await jest.advanceTimersByTimeAsync(3_900);
    await grow(3);
    expect([top, FragmentLanding.isShort(location)]).toEqual([3000, false]);
  });

  test.each<[string, () => unknown]>([
    ["the visitor scrolls", () => window.dispatchEvent(new Event("wheel"))],
    [
      "the app does",
      () => {
        top = 200;
        scroller.dispatchEvent(new Event("scroll"));
      },
    ],
    ["four seconds have gone by", () => jest.advanceTimersByTimeAsync(4_000)],
  ])("is left alone once %s", async (_, stop) => {
    await grow(1);
    drawn();
    start(3000);
    await stop();
    const stands = top;
    await grow(3);
    expect([top, FragmentLanding.isShort(location)]).toEqual([stands, false]);
  });
});

test("a page is at its section where the app's CSS has its box scroll smoothly", () => {
  const scroller = document.body.appendChild(document.createElement("div"));
  const section = scroller.appendChild(document.createElement("h2"));
  section.id = "first";
  const place = { top: 900, glidesTo: null as number | null };
  Object.defineProperties(scroller, {
    scrollTop: { get: () => place.top, set: (to: number) => (place.glidesTo = to) },
    scrollTo: { value: ({ top }: { top: number }) => Object.assign(place, { top, glidesTo: null }) },
  });
  section.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
  section.getBoundingClientRect = () => new DOMRect(0, 900 - place.top);
  FragmentLanding.start({ ...location, hash: "#first" }, () => scroller);
  expect(place).toEqual({ top: 900, glidesTo: null });
  FragmentLanding.end();
  scroller.remove();
});

test("a page is at the place it was left at where the app's CSS has its box scroll smoothly", () => {
  const scroller = document.body.appendChild(document.createElement("div"));
  const place = { top: 0, glidesTo: null as number | null };
  Object.defineProperties(scroller, {
    scrollTop: { get: () => place.top, set: (to: number) => (place.glidesTo = to) },
    scrollTo: { value: ({ top }: { top: number }) => Object.assign(place, { top, glidesTo: null }) },
  });
  FragmentLanding.start(location, () => scroller, 700);
  expect(place).toEqual({ top: 700, glidesTo: null });
  FragmentLanding.end();
  scroller.remove();
});
