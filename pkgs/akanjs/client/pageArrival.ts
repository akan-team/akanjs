import { keepRecent } from "../common/keepRecent";
import type { PageGuide } from "./pageGuide";
import { whenIdle } from "./whenIdle";

export const FIELDS = "input, textarea, select, [contenteditable]";
const CONTROLS = `a, button, [tabindex], ${FIELDS}`;
const BARS = "#topInsetContainer, #bottomInsetContainer";
//? Past the page's own effects, one of which may take the focus, and long enough for a reader to know a new region.
const SETTLE_MS = 100;

export interface Place {
  element: WeakRef<Element>;
  href: string | undefined;
}

export interface Departure {
  title: string;
  left: Element | null;
  href: string | undefined;
  text: string | null | undefined;
  bar: Element | null;
}

//? A CSR link in a shell draws no `href`, and names its path as `data-href` instead.
export const hrefOf = (element: Element | null) =>
  element?.getAttribute("href") ?? element?.getAttribute("data-href") ?? undefined;

/** Takes the keyboard and a screen reader along to a page that comes without a document load. */
export class PageArrival {
  //? No browser goes back further: Chrome and Firefox keep 50 entries of a tab, WebKit 100.
  static readonly #keptPlaces = 100;
  static readonly #places = new Map<string, Place>();
  static #isWatching = false;
  static #path: string | undefined;
  static #last: Element | null = null;
  static #from: Departure | null = null;
  /** The move whose page is drawn, until the next one begins. */
  static #arrived: Departure | null = null;
  static #guide: typeof PageGuide | null = null;
  static #guiding: Promise<typeof PageGuide | null> | null = null;

  /** `path` is that of the page the document came with; left out where the first one is still to be drawn. */
  static watch(path?: string) {
    PageArrival.#path = path;
    if (PageArrival.#isWatching) return;
    PageArrival.#isWatching = true;
    //? Not `document.activeElement` at the move: Safari focuses no link or button it is pressed on, and a control that
    //? its press disables or takes away has lost the focus by then.
    const note = ({ target }: Event) => {
      if (target instanceof Element) PageArrival.#last = target.closest(CONTROLS) ?? target;
      void PageArrival.#guided();
    };
    for (const type of ["focusin", "click"]) window.addEventListener(type, note, true);
    const prepare = () => whenIdle(() => void PageArrival.#guided());
    if (document.readyState === "complete") prepare();
    else window.addEventListener("load", prepare, { once: true });
  }

  /** Told before another page is drawn, with the history entry a Back may show this one on again. */
  static leave(entry?: string) {
    if (PageArrival.#path === undefined) return;
    const left = PageArrival.#last;
    const href = hrefOf(left);
    //? A field focused on the way back would raise a phone's keyboard.
    if (entry && left && !left.matches(FIELDS))
      keepRecent(PageArrival.#places, entry, { element: new WeakRef(left), href }, PageArrival.#keptPlaces);
    const [text, bar] = [left?.textContent, left?.closest(BARS) ?? null];
    PageArrival.#from = { title: document.title, left, href, text, bar };
    PageArrival.#arrived = null;
    if (PageArrival.#guide) PageArrival.#guide.hush();
    else void PageArrival.#guided();
  }

  /** Told as the page of `path` is drawn in front, on the history entry `entry`. */
  static arrive(path: string, entry = "") {
    const from = PageArrival.#from;
    const place = PageArrival.#places.get(entry);
    const isMoved = path !== PageArrival.#path;
    PageArrival.#path = path;
    PageArrival.#places.delete(entry);
    if (!from || !isMoved) return;
    PageArrival.#arrived = from;
    PageArrival.#settled(from, (guide) => {
      if (guide.isStaying(from, place)) return;
      PageArrival.#last = null;
      guide.focusStart(from, place);
    });
  }

  /** Told once the document has the title of the page drawn. */
  static say() {
    const from = PageArrival.#from;
    //? The page being left may have its own title only now, as its head waited for data.
    if (!from || PageArrival.#arrived !== from) return;
    PageArrival.#from = null;
    PageArrival.#settled(from, (guide) => guide.say(from.title));
  }

  static #settled(from: Departure, act: (guide: typeof PageGuide) => void) {
    setTimeout(async () => {
      const guide = await PageArrival.#guided();
      if (guide && PageArrival.#arrived === from) act(guide);
    }, SETTLE_MS);
  }

  //? Not with the page, which does not need it to be drawn, and not at the first press alone: a tab nobody touched before
  //? a release would ask for a file the new servers no longer have.
  static #guided() {
    PageArrival.#guiding ??= import("./pageGuide").then(
      async ({ PageGuide }) => {
        PageArrival.#guide = PageGuide;
        if (!PageArrival.#from && !PageArrival.#arrived) return PageGuide;
        PageGuide.hush();
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        return PageGuide;
      },
      () => {
        PageArrival.#guiding = null;
        return null;
      },
    );
    return PageArrival.#guiding;
  }
}
