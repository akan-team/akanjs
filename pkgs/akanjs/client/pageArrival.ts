const FIELDS = "input, textarea, select, [contenteditable]";
const CONTROLS = `a, button, [tabindex], ${FIELDS}`;
const BARS = "#topInsetContainer, #bottomInsetContainer";
//? Past the page's own effects, one of which may take the focus, and long enough for a reader to know a new region.
const SETTLE_MS = 100;

interface Place {
  element: WeakRef<Element>;
  href: string | undefined;
}

interface Departure {
  title: string;
  left: Element | null;
  href: string | undefined;
  text: string | null | undefined;
  bar: Element | null;
  isMoved: boolean;
}

const isLive = (element: Element | null | undefined): element is HTMLElement =>
  !!element?.isConnected &&
  !element.matches("html, body") &&
  !element.closest("[inert], [hidden]") &&
  (element.checkVisibility?.({ visibilityProperty: true }) ?? true);

const firstLive = (selector: string) => [...document.querySelectorAll(selector)].find(isLive);

//? A CSR link in a shell draws no `href`, and names its path as `data-href` instead.
const hrefOf = (element: Element | null) =>
  element?.getAttribute("href") ?? element?.getAttribute("data-href") ?? undefined;

const linkTo = (href: string | undefined, root: ParentNode = document) =>
  href ? [...root.querySelectorAll("a")].find((a) => hrefOf(a) === href && isLive(a)) : undefined;

//? The header of an article holds the article's own heading, one outside any holds the frame's, such as a logo.
const isOfFrame = (heading: Element) =>
  heading.closest("header, footer, nav")?.closest("main, article, section") === null;

const headingOf = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((heading) => isLive(heading) && !isOfFrame(heading));

const pageHeading = () => headingOf("main h1") ?? headingOf("h1");

/** Takes the keyboard and a screen reader along to a page that comes without a document load. */
export class PageArrival {
  static readonly #places = new Map<string, Place>();
  static #isWatching = false;
  static #path: string | undefined;
  static #last: Element | null = null;
  static #from: Departure | null = null;
  static #region: { host: Element; text: Element } | null = null;

  /** `path` is that of the page the document came with; left out where the first one is still to be drawn. */
  static watch(path?: string) {
    PageArrival.#path = path;
    if (PageArrival.#isWatching) return;
    PageArrival.#isWatching = true;
    //? Not `document.activeElement` at the move: Safari focuses no link or button it is pressed on, and a control that
    //? its press disables or takes away has lost the focus by then.
    const note = ({ target }: Event) => {
      if (target instanceof Element) PageArrival.#last = target.closest(CONTROLS) ?? target;
    };
    for (const type of ["focusin", "click"]) window.addEventListener(type, note, true);
  }

  /** Told before another page is drawn, with the history entry a Back may show this one on again. */
  static leave(entry?: string) {
    if (PageArrival.#path === undefined) return;
    const left = PageArrival.#last;
    const href = hrefOf(left);
    //? A field focused on the way back would raise a phone's keyboard.
    if (entry && left && !left.matches(FIELDS)) PageArrival.#places.set(entry, { element: new WeakRef(left), href });
    const [text, bar] = [left?.textContent, left?.closest(BARS) ?? null];
    PageArrival.#from = { title: document.title, left, href, text, bar, isMoved: false };
    PageArrival.#clearRegion();
  }

  /** Told as the page of `path` is drawn in front, on the history entry `entry`. */
  static arrive(path: string, entry = "") {
    const from = PageArrival.#from;
    const place = PageArrival.#places.get(entry);
    const isMoved = path !== PageArrival.#path;
    PageArrival.#path = path;
    PageArrival.#places.delete(entry);
    if (!from || !isMoved) return;
    from.isMoved = true;
    setTimeout(() => {
      if (!PageArrival.#from || PageArrival.#from === from) PageArrival.#focus(from, place);
    }, SETTLE_MS);
  }

  /** Told once the document has the title of the page drawn. */
  static say() {
    const from = PageArrival.#from;
    //? The page being left may have its own title only now, as its head waited for data.
    if (!from?.isMoved) return;
    PageArrival.#from = null;
    setTimeout(() => {
      const { title, activeElement } = document;
      if (PageArrival.#from || !PageArrival.#region) return;
      const heading = pageHeading();
      const words = (title === from.title && heading?.textContent) || title;
      const isRead = !!heading && heading === activeElement && heading.textContent?.trim() === words.trim();
      if (!isRead) PageArrival.#region.text.textContent = words;
    }, SETTLE_MS);
  }

  static #focus({ left, href, text, bar }: Departure, place: Place | undefined) {
    if (!left && !place) return;
    const at = document.activeElement;
    //? React draws a link of the next page into the element of the one pressed, where both pages have one in that place.
    //? A field's text is what is typed into it, by which it is no other element.
    const isStillThere =
      isLive(left) && (left.matches(FIELDS) || (!!href && hrefOf(left) === href) || left.textContent === text);
    if (isStillThere || (at !== left && isLive(at)) || firstLive('[aria-modal="true"]')) return;
    PageArrival.#last = null;
    const kept = place?.element.deref();
    const target =
      (bar && linkTo(href, bar)) ?? (isLive(kept) ? kept : linkTo(place?.href)) ?? PageArrival.#startOfPage();
    target?.focus({ preventScroll: true });
    if (!target || document.activeElement === target) return;
    const { outline } = target.style;
    target.tabIndex = -1;
    target.style.outline = "none";
    const putBack = () => {
      target.removeAttribute("tabindex");
      target.style.outline = outline;
    };
    target.addEventListener("blur", putBack, { once: true });
    target.focus({ preventScroll: true });
  }

  static #startOfPage() {
    const start = pageHeading() ?? firstLive("main") ?? headingOf("h2, h3");
    //? Above the view, where a scroll was put back, it would take a screen reader and the page with it to the top.
    return start && start.getBoundingClientRect().top >= -1 ? start : undefined;
  }

  static #clearRegion() {
    if (PageArrival.#region?.host.isConnected) {
      PageArrival.#region.text.textContent = "";
      return;
    }
    const host = document.createElement("div");
    const text = document.createElement("div");
    host.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
    text.setAttribute("aria-live", "polite");
    //? Closed, so an app's own test that looks for a text of its page does not find the title here as well.
    host.attachShadow({ mode: "closed" }).append(text);
    document.body.append(host);
    PageArrival.#region = { host, text };
  }
}
