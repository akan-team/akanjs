import { type Departure, FIELDS, hrefOf, type Place } from "./pageArrival";

const isLive = (element: Element | null | undefined): element is HTMLElement =>
  !!element?.isConnected &&
  !element.matches("html, body") &&
  !element.closest("[inert], [hidden]") &&
  (element.checkVisibility?.({ visibilityProperty: true }) ?? true);

const firstLive = (selector: string) => [...document.querySelectorAll(selector)].find(isLive);

const linkTo = (href: string | undefined, root: ParentNode = document) =>
  href ? [...root.querySelectorAll("a")].find((a) => hrefOf(a) === href && isLive(a)) : undefined;

//? The header of an article holds the article's own heading, one outside any holds the frame's, such as a logo.
const isOfFrame = (heading: Element) =>
  heading.closest("header, footer, nav")?.closest("main, article, section") === null;

const headingOf = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((heading) => isLive(heading) && !isOfFrame(heading));

const pageHeading = () => headingOf("main h1") ?? headingOf("h1");

/** Finds where a page that was moved to starts, and tells a screen reader of it. No page loads it before a first press. */
export class PageGuide {
  static #region: { host: Element; text: Element } | null = null;

  /** Whether the focus is where it should be: still on what was pressed, or where the new page put it. */
  static isStaying({ left, href, text }: Departure, place: Place | undefined): boolean {
    if (!left && !place) return true;
    const at = document.activeElement;
    //? React draws a link of the next page into the element of the one pressed, where both pages have one in that place.
    //? A field's text is what is typed into it, by which it is no other element.
    const isStillThere =
      isLive(left) && (left.matches(FIELDS) || (!!href && hrefOf(left) === href) || left.textContent === text);
    return isStillThere || (at !== left && isLive(at)) || !!firstLive('[aria-modal="true"]');
  }

  static focusStart({ href, bar }: Departure, place: Place | undefined) {
    const kept = place?.element.deref();
    const target =
      (bar && linkTo(href, bar)) ?? (isLive(kept) ? kept : linkTo(place?.href)) ?? PageGuide.#startOfPage();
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

  /** Says the title, or the heading where the title is still `leftTitle`, unless the focus just went to those words. */
  static say(leftTitle: string) {
    const { title, activeElement } = document;
    if (!PageGuide.#region) return;
    const heading = pageHeading();
    const words = (title === leftTitle && heading?.textContent) || title;
    const isRead = !!heading && heading === activeElement && heading.textContent?.trim() === words.trim();
    if (!isRead) PageGuide.#region.text.textContent = words;
  }

  /** Takes back what was said, or lays the region it will be said in. */
  static hush() {
    if (PageGuide.#region?.host.isConnected) {
      PageGuide.#region.text.textContent = "";
      return;
    }
    const host = document.createElement("div");
    const text = document.createElement("div");
    host.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
    text.setAttribute("aria-live", "polite");
    //? Closed, so an app's own test that looks for a text of its page does not find the title here as well.
    host.attachShadow({ mode: "closed" }).append(text);
    document.body.append(host);
    PageGuide.#region = { host, text };
  }
}
