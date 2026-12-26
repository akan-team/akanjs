interface PageInkOptions {
  ignored: string;
  cover: string;
}

const drawnTags: ReadonlySet<string> = new Set(["IMG", "svg", "CANVAS", "VIDEO", "IFRAME", "INPUT", "TEXTAREA"]);

//* Whether anything is drawn on the screen: it stops at the first thing it finds, so a page that is well costs a few elements a look and only a blank one is walked to its end.
export class PageInk {
  static isBlank({ ignored }: Pick<PageInkOptions, "ignored">) {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
      node instanceof Element && (node.matches("script,style,template,noscript") || (ignored && node.matches(ignored)))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
    );
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const element = node instanceof Element ? node : node.nodeValue?.trim() ? node.parentElement : null;
      if (!element || (node === element && !drawnTags.has(element.tagName))) continue;
      if (PageInk.#isSeen(element)) return false;
    }
    return true;
  }

  static isCovered({ cover }: Pick<PageInkOptions, "cover">) {
    return !!cover && !!document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.closest(cover);
  }

  static #isSeen(element: Element) {
    const { width, height, top, right, bottom, left } = element.getBoundingClientRect();
    if (!width || !height || bottom <= 0 || right <= 0 || top >= window.innerHeight || left >= window.innerWidth)
      return false;
    //? Safari has no `checkVisibility` before 17.4; there an element with a box counts as seen.
    return element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
  }
}
