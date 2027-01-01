import "../test/registerDom";
import { afterEach, expect, test } from "bun:test";
import type { Location } from "akanjs/client";
import { act, useState } from "react";
import { mount } from "../ui/testHelpers.fixture";
import { CsrInstances } from "./CsrInstances";
import { CsrPageReadiness } from "./csrPageReadiness";
import { useCsrPlace, useCsrTurn } from "./csrTurn";
import { FragmentLanding } from "./FragmentLanding";
import type { CsrLocationState } from "./useCsrLocationState";
import type { CsrRefs } from "./useCsrRefs";

const pathRoute = {
  path: "/room/:id",
  pageState: { remount: false, transition: "none", previousPageStays: "untilDrawn" },
  renderRootLayouts: [],
  renderLayouts: [{ keep: true, render: () => null }],
  renderPage: { render: async () => null },
};
const at = (entryId: string) => ({ href: `/room/${entryId}`, entryId, pathRoute }) as unknown as Location;
const [a, b] = [at("turn-a"), at("turn-b")];
const Turn = () => {
  useCsrTurn({ setLocationState: () => undefined } as unknown as CsrLocationState);
  return null;
};
const turnBack = () => {
  CsrInstances.finishTurn();
  CsrInstances.drew([{ location: b }]);
  CsrInstances.land(b, a, { isInPlace: true, isDrawn: false });
  return mount(<Turn />);
};
afterEach(() => CsrInstances.finishTurn());

test("a page gone back to takes its place once it is drawn, and for as long as it may the one before stays", () => {
  const { unmount } = turnBack();
  expect(CsrInstances.turn?.to).toBe(a);
  CsrPageReadiness.report("turn-a", "page", false);
  expect(CsrInstances.turn).toBeNull();
  CsrPageReadiness.drop("turn-a", "page");
  unmount();
});

test("one drawn before anybody waited for it takes its place at once", () => {
  CsrPageReadiness.report("turn-a", "page", false);
  const { unmount } = turnBack();
  expect(CsrInstances.turn).toBeNull();
  CsrPageReadiness.drop("turn-a", "page");
  unmount();
});

test("one nothing draws ahead, under a layout that keeps and has not drawn, is not waited for", () => {
  const draw = CsrPageReadiness.holdUndrawn("turn-b");
  const { unmount } = turnBack();
  expect(CsrInstances.turn).toBeNull();
  draw();
  unmount();
});

test("nor is one whose layout stops drawing as it is waited for", () => {
  const { unmount } = turnBack();
  expect(CsrInstances.turn?.to).toBe(a);
  const draw = CsrPageReadiness.holdUndrawn("turn-b");
  expect(CsrInstances.turn).toBeNull();
  draw();
  unmount();
});

test("the next address is at its own place at once, and is not drawn on to that of the one before", () => {
  const scroller = document.createElement("div");
  const pageContentRef = { current: scroller };
  let show: (location: Location) => void = () => undefined;
  const Place = () => {
    const [location, setLocation] = useState(a);
    show = setLocation;
    useCsrPlace(
      { pageContentRef } as CsrRefs,
      { location, getScrollTop: ({ entryId }) => (entryId === "turn-b" ? 40 : 700) } as CsrLocationState,
    );
    return null;
  };
  const { unmount } = mount(<Place />);
  FragmentLanding.start(a, () => scroller, 700);
  expect([scroller.scrollTop, FragmentLanding.isShort(a)]).toEqual([700, true]);
  act(() => show(b));
  expect([scroller.scrollTop, FragmentLanding.isShort(a)]).toEqual([40, false]);
  unmount();
});

test.each([false, true])("a page opened at a section is there at once (remount: %s)", (remount) => {
  const scroller = document.createElement("div");
  const section = scroller.appendChild(document.createElement("h2"));
  section.id = "late";
  section.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
  section.getBoundingClientRect = () => new DOMRect(0, 900 - scroller.scrollTop);
  const opened = {
    ...{ ...a, href: "/room/c#late", hash: "#late" },
    pathRoute: { ...pathRoute, pageState: { ...pathRoute.pageState, remount } },
  } as unknown as Location;
  const Place = () => {
    useCsrPlace(
      { pageContentRef: { current: scroller } } as CsrRefs,
      { location: opened, getScrollTop: () => null } as unknown as CsrLocationState,
    );
    return null;
  };
  const { unmount } = mount(<Place />);
  expect(scroller.scrollTop).toBe(900);
  unmount();
});

test("a page opened at a section that comes late is not at the place of the one before in the same box", () => {
  const scroller = document.createElement("div");
  scroller.scrollTop = 700;
  const opened = {
    ...{ ...b, href: "/room/b#late", hash: "#late" },
    pathRoute: { ...pathRoute, pageState: {} },
  } as unknown as Location;
  const Place = () => {
    useCsrPlace(
      { pageContentRef: { current: scroller } } as CsrRefs,
      { location: opened, getScrollTop: () => null } as unknown as CsrLocationState,
    );
    return null;
  };
  const { unmount } = mount(<Place />);
  expect(scroller.scrollTop).toBe(0);
  unmount();
});

test.each([
  ["opened again is where it was left", 700],
  ["opened for the first time is at its top", 0],
])("a page %s without a glide, where the app's CSS has its box scroll smoothly", (_, left) => {
  const place = { top: 300, glidesTo: null as number | null };
  const scroller = document.createElement("div");
  Object.defineProperties(scroller, {
    scrollTop: { get: () => place.top, set: (to: number) => (place.glidesTo = to) },
    scrollTo: { value: ({ top }: { top: number }) => Object.assign(place, { top, glidesTo: null }) },
  });
  const Place = () => {
    useCsrPlace(
      { pageContentRef: { current: scroller } } as CsrRefs,
      { location: a, getScrollTop: () => left } as unknown as CsrLocationState,
    );
    return null;
  };
  const { unmount } = mount(<Place />);
  expect(place).toEqual({ top: left, glidesTo: null });
  unmount();
});
