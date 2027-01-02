const proto: object = HTMLElement.prototype;
const frames = new Map<number, FrameRequestCallback>();

/** Tells of an element as a browser does: after a frame, once as it is observed and then as it comes in sight or goes. */
export class DrawnObserver {
  static readonly #all = new Set<DrawnObserver>();
  readonly #told = new Map<Element, boolean | null>();
  readonly #seen: IntersectionObserverCallback;
  constructor(seen: IntersectionObserverCallback) {
    this.#seen = seen;
    DrawnObserver.#all.add(this);
  }
  observe(el: Element) {
    this.#told.set(el, null);
  }
  unobserve(el: Element) {
    this.#told.delete(el);
  }
  disconnect() {
    DrawnObserver.#all.delete(this);
  }

  static tell() {
    for (const observer of DrawnObserver.#all)
      for (const [target, told] of observer.#told) {
        const isIntersecting = DrawnBoxes.isInSight(target);
        if (isIntersecting === told) continue;
        observer.#told.set(target, isIntersecting);
        observer.#seen([{ isIntersecting, target } as IntersectionObserverEntry], observer as never);
      }
  }
}

/**
 * Lays out blocks under one another, as no DOM without a browser does: one of `data-high` is that high, any other as high
 * as what it holds. What has `overflow-y: auto` and a height of its own scrolls, else the page does, which is 400 high.
 */
export class DrawnBoxes {
  static readonly #scrolled = new WeakMap<Element, number>();
  static readonly #pageHeight = 400;
  /** How often anything asked where something is. */
  static reads = 0;
  /** How often anything asked whether an element has a box, which its style tells. */
  static styleReads = 0;

  static install() {
    const read = (key: string, get: (el: Element) => number) =>
      Object.defineProperty(proto, key, {
        configurable: true,
        get(this: Element) {
          DrawnBoxes.reads += 1;
          return get(this);
        },
      });
    read("scrollHeight", (el) => Math.max(DrawnBoxes.#inner(el), DrawnBoxes.#outer(el)));
    read("clientHeight", (el) => DrawnBoxes.#outer(el));
    read("offsetHeight", (el) => DrawnBoxes.#outer(el));
    Object.defineProperty(proto, "scrollTop", {
      configurable: true,
      get(this: Element) {
        return DrawnBoxes.#topOf(this);
      },
      set(this: Element, value: number) {
        DrawnBoxes.#scrolled.set(this, value);
        DrawnBoxes.#topOf(this);
      },
    });
    Object.assign(proto, {
      scrollBy(this: HTMLElement, { top }: { top: number }) {
        this.scrollTop += top;
      },
    });
    Object.assign(Element.prototype, {
      getBoundingClientRect(this: Element) {
        DrawnBoxes.reads += 1;
        const [top, height] = DrawnBoxes.#isDrawn(this) ? [DrawnBoxes.topOn(this), DrawnBoxes.#outer(this)] : [0, 0];
        const scale = Number(this.closest<HTMLElement>("[data-scale]")?.dataset.scale ?? 1);
        return { top: top * scale, height: height * scale, bottom: (top + height) * scale };
      },
      checkVisibility(this: Element) {
        DrawnBoxes.styleReads += 1;
        return DrawnBoxes.#isDrawn(this);
      },
      getClientRects(this: Element) {
        DrawnBoxes.reads += 1;
        return DrawnBoxes.#isDrawn(this) ? [{}] : [];
      },
    });
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: document.documentElement });
    globalThis.requestAnimationFrame = (run) => {
      const id = Math.max(0, ...frames.keys()) + 1;
      frames.set(id, run);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => void frames.delete(id);
  }

  /** How many wait for the next frame. */
  static get waiting() {
    return frames.size;
  }

  static async runFrame() {
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run(performance.now());
    //? What the callbacks left to a microtask is done before a browser looks at what is in sight.
    await new Promise((resolve) => setImmediate(resolve));
    DrawnObserver.tell();
  }

  static isInSight(el: Element) {
    if (!DrawnBoxes.#isDrawn(el)) return false;
    const box = DrawnBoxes.#boxOf(el);
    const from = box ? DrawnBoxes.topOn(box) : 0;
    const top = DrawnBoxes.topOn(el);
    return top + DrawnBoxes.#outer(el) >= from && top <= from + DrawnBoxes.#outer(box ?? document.documentElement);
  }

  /** Where the element begins on screen. */
  static topOn(el: Element): number {
    const parent = el.parentElement;
    if (!parent || parent === document.documentElement) return -DrawnBoxes.#topOf(document.documentElement);
    let top = DrawnBoxes.topOn(parent) - (DrawnBoxes.#isScroller(parent) ? DrawnBoxes.#topOf(parent) : 0);
    for (const sibling of parent.children) {
      if (sibling === el) break;
      top += DrawnBoxes.#outer(sibling);
    }
    return getComputedStyle(el).position === "sticky" ? Math.max(top, DrawnBoxes.#edgeOf(el)) : top;
  }

  static #boxOf(el: Element) {
    let box = el.parentElement;
    while (box && !DrawnBoxes.#isScroller(box)) box = box.parentElement;
    return box;
  }

  static #edgeOf(el: Element) {
    const box = DrawnBoxes.#boxOf(el);
    return box ? DrawnBoxes.topOn(box) : 0;
  }

  /** A box that has become too small to stand there stays where that left it. */
  static #topOf(el: Element) {
    const most = Math.max(DrawnBoxes.#inner(el) - DrawnBoxes.#outer(el), 0);
    const top = Math.min(Math.max(DrawnBoxes.#scrolled.get(el) ?? 0, 0), most);
    DrawnBoxes.#scrolled.set(el, top);
    return top;
  }

  static #isScroller(el: Element) {
    return !!(el as HTMLElement).dataset.high && (el as HTMLElement).style.overflowY === "auto";
  }

  static #isDrawn(el: Element): boolean {
    const { display } = getComputedStyle(el);
    if (display === "contents" || !el.isConnected) return false;
    for (let at: Element | null = el; at; at = at.parentElement)
      if (getComputedStyle(at).display === "none") return false;
    return true;
  }

  static #inner(el: Element) {
    return [...el.children].reduce((sum, child) => sum + DrawnBoxes.#outer(child), 0);
  }

  static #outer(el: Element): number {
    if (el === document.documentElement) return DrawnBoxes.#pageHeight;
    if (getComputedStyle(el).display === "none") return 0;
    const { high } = (el as HTMLElement).dataset;
    return high ? Number(high) : DrawnBoxes.#inner(el);
  }
}
