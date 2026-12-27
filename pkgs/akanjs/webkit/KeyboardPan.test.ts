import "../test/registerDom";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { until } from "../test/until";
import { KeyboardPan } from "./KeyboardPan";

class FakeVisualViewport extends EventTarget {
  height = 700;
  offsetTop = 0;
  scale = 1;
}

const kept = (["visualViewport", "innerHeight", "scrollY", "scrollTo"] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(window, name)] as const,
);
let viewport: FakeVisualViewport;
let documentTop = 0;
let isChrome = false;
let revealed: string[] = [];
let stop: () => void;

const place = (el: Element, top: number, bottom: number) =>
  Object.assign(el, { getBoundingClientRect: () => ({ top, bottom }) as DOMRect });
const focus = (id: string) => document.getElementById(id)?.focus();
/** The keys come up over a field Safari has moved the document for, by `by`. */
const keysCome = async (by: number) => {
  if (!isChrome) documentTop = by;
  Object.assign(viewport, { height: 362, offsetTop: by });
  viewport.dispatchEvent(new Event("resize"));
  viewport.dispatchEvent(new Event("scroll"));
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
};

beforeEach(() => {
  viewport = new FakeVisualViewport();
  [documentTop, revealed, isChrome] = [0, [], false];
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 700, configurable: true });
  Object.defineProperty(window, "scrollY", { get: () => documentTop, configurable: true });
  const scrollTo = (_x: number, y: number) => {
    documentTop = y;
    if (!isChrome) viewport.offsetTop = y;
  };
  document.documentElement.scrollIntoView = () => {
    documentTop = 0;
    viewport.offsetTop = 0;
  };
  Object.defineProperty(window, "scrollTo", { value: scrollTo, configurable: true });
  document.body.innerHTML = `
    <div class="akan-csr-frame"><div id="page"><input id="high" /><input id="low" /></div><input id="composer" /></div>
    <div data-akan-overlay><input id="dialog" /></div>`;
  const page = document.getElementById("page") as HTMLElement;
  place(page, 0, 362);
  for (const [id, top] of [
    ["high", 100],
    ["low", 520],
    ["composer", 300],
    ["dialog", 500],
  ] as const) {
    const field = place(document.getElementById(id) as HTMLElement, top, top + 40);
    field.scrollIntoView = () => void revealed.push(id);
  }
  stop = new KeyboardPan(() => page).watch();
});
afterEach(() => {
  stop();
  document.body.innerHTML = "";
  Reflect.deleteProperty(document.documentElement, "scrollIntoView");
  for (const [name, own] of kept)
    if (own) Object.defineProperty(window, name, own);
    else Reflect.deleteProperty(window, name);
});

test("a field low on the page is scrolled to inside it, and the document stays where it was", async () => {
  focus("low");
  await keysCome(168);
  expect([documentTop, revealed]).toEqual([0, ["low"]]);
});

test("a field the keys leave in view, or one in a bar of the frame, moves no page", async () => {
  for (const id of ["high", "composer"]) {
    focus(id);
    await keysCome(20);
    expect([id, documentTop, revealed]).toEqual([id, 0, []]);
  }
});

test("Chrome's own view of the page is put back once Chrome is done moving it, and never before", async () => {
  isChrome = true;
  focus("composer");
  for (const top of [27, 104, 253, 312]) {
    await keysCome(top);
    expect(viewport.offsetTop).toBe(top);
  }
  await until(() => viewport.offsetTop === 0);
  expect(revealed).toEqual([]);
});

test("what Safari leaves moved once the keys are gone is put back too, those of a dialog included", async () => {
  for (const id of ["low", "dialog"]) {
    focus(id);
    await keysCome(168);
    (document.activeElement as HTMLElement).blur();
    documentTop = 40;
    viewport.dispatchEvent(new Event("resize"));
    expect([id, documentTop]).toEqual([id, 0]);
  }
});

test("a field in a dialog and a page a person has zoomed are left to Safari", async () => {
  focus("dialog");
  await keysCome(120);
  expect([documentTop, revealed]).toEqual([120, []]);
  focus("low");
  viewport.scale = 2;
  await keysCome(90);
  expect([documentTop, revealed]).toEqual([90, []]);
});

test("a window made smaller leaves a person where they scrolled to, away from the field", async () => {
  focus("low");
  Object.defineProperty(window, "innerHeight", { value: 362, configurable: true });
  await keysCome(0);
  expect(revealed).toEqual([]);
});

test("nothing is moved once the page has stopped watching", async () => {
  focus("low");
  stop();
  await keysCome(168);
  expect([documentTop, revealed]).toEqual([168, []]);
});
