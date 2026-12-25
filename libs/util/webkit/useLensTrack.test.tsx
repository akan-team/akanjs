import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";

class FakeElement extends EventTarget {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly style = { touchAction: "", setProperty: () => undefined };
  parentElement: FakeElement | null = null;
  isActive = false;
  clicks = 0;
  readonly clickListeners: ((event: object) => void)[] = [];
  constructor(box: Record<string, number> = {}) {
    super();
    Object.assign(this, { offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0, ...box });
  }
  override addEventListener(type: string, listener: (event: object) => void) {
    //? `isTrusted` of a made event is always false and cannot be redefined, so the click handler is called directly.
    if (type === "click") this.clickListeners.push(listener);
    else super.addEventListener(type, listener);
  }
  append(...children: FakeElement[]) {
    for (const child of children) child.parentElement = this;
    this.children.push(...children);
  }
  contains(other: unknown) {
    return other === this;
  }
  matches() {
    return this.isActive;
  }
  click() {
    this.clicks += 1;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0 };
  }
}
class FakeObserver {
  observe() {}
  disconnect() {}
}

describe("useLensTrack", () => {
  const names = ["document", "HTMLElement", "getComputedStyle", "ResizeObserver", "MutationObserver"] as const;
  const before = Object.fromEntries(names.map((name) => [name, Reflect.get(globalThis, name)]));
  const page = new EventTarget();
  const wide = { clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0, scrollWidth: 300, clientWidth: 300 };
  let overflowX = "visible";
  let track: FakeElement, pill: FakeElement, first: FakeElement, second: FakeElement;
  let leave = () => undefined as unknown;

  const pointer = (type: string, x: number) =>
    Object.assign(new Event(type), { button: 0, pointerType: "touch", clientX: x, clientY: 10 });
  const pressOn = (item: FakeElement, x: number) => {
    const down = pointer("pointerdown", x);
    Object.defineProperty(down, "target", { value: item });
    track.dispatchEvent(down);
  };
  const clicksLetThrough = (item: FakeElement) => {
    const click = { target: item, isTrusted: true, isPrevented: false };
    const event = { ...click, preventDefault: () => void (click.isPrevented = true), stopPropagation: () => undefined };
    for (const listener of track.clickListeners) listener(event);
    return !click.isPrevented;
  };
  const mount = async (width: object = {}) => {
    const { useLensTrack } = await import("./useLensTrack");
    track = new FakeElement({ ...wide, ...width });
    pill = new FakeElement();
    first = new FakeElement({ offsetLeft: 0, offsetWidth: 100, offsetHeight: 20 });
    second = new FakeElement({ offsetLeft: 100, offsetWidth: 100, offsetHeight: 20 });
    first.isActive = true;
    track.append(pill, first, second);
    useLensTrack();
  };

  beforeAll(() => {
    Object.assign(globalThis, {
      document: page,
      HTMLElement: FakeElement,
      getComputedStyle: () => ({ overflowX }),
      ResizeObserver: class extends FakeObserver {
        constructor(measure: () => void) {
          super();
          this.observe = measure;
        }
      },
      MutationObserver: FakeObserver,
    });
    void mock.module("react", () => ({
      useRef: () => ({ current: pill }),
      useLayoutEffect: (run: () => () => unknown) => (leave = run()),
    }));
  });
  beforeEach(() => {
    overflowX = "visible";
  });
  afterEach(() => leave());
  afterAll(() => Object.assign(globalThis, before));

  it("clicks the item a finger was dragged to, in place of the one it was put down on", async () => {
    await mount();
    pressOn(first, 50);
    page.dispatchEvent(pointer("pointermove", 150));
    page.dispatchEvent(pointer("pointerup", 150));
    expect(clicksLetThrough(first)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([first.clicks, second.clicks]).toEqual([0, 1]);
  });

  it("picks nothing when a finger goes from another item back to the one already chosen", async () => {
    await mount();
    pressOn(second, 150);
    page.dispatchEvent(pointer("pointermove", 50));
    page.dispatchEvent(pointer("pointerup", 50));
    expect(clicksLetThrough(second)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([first.clicks, second.clicks]).toEqual([0, 0]);
  });

  it("keeps a sideways drag from the page's own back swipe, unless the row itself scrolls", async () => {
    await mount();
    expect([track.attributes.get("data-akan-drag"), track.style.touchAction]).toEqual(["x", "pan-y"]);
    leave();
    expect(track.attributes.has("data-akan-drag")).toBe(false);
    overflowX = "auto";
    await mount({ scrollWidth: 600 });
    expect([track.attributes.has("data-akan-drag"), track.style.touchAction]).toEqual([false, ""]);
  });
});
