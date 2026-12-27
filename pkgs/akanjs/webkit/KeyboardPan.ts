const pinchedScale = 1.01;
//? A resize of the window leaves no room under the visible part, and a phone's own bars far less than this.
const keysMinHeight = 120;

/**
 * Safari on an iPhone brings a field the keys would cover into view by moving the whole document up. The frame has
 * made room for it by then, so what shows is half a page over a black one; this puts the document back and scrolls
 * the page itself to its field.
 * @internal
 */
export class KeyboardPan {
  readonly #boxOf: () => HTMLElement | null;

  constructor(boxOf: () => HTMLElement | null) {
    this.#boxOf = boxOf;
  }

  watch() {
    const viewport = window.visualViewport;
    if (!viewport) return () => undefined;
    let frame = 0;
    const putBack = () => {
      if (viewport.scale > pinchedScale || KeyboardPan.#isInOverlay(document.activeElement)) return;
      if (viewport.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);
    };
    const onResize = () => {
      putBack();
      cancelAnimationFrame(frame);
      if (viewport.scale > pinchedScale || window.innerHeight - viewport.height < keysMinHeight) return;
      //? The second frame is the first one laid out at the height this resize gave the page.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => this.#reveal());
      });
    };
    viewport.addEventListener("resize", onResize);
    viewport.addEventListener("scroll", putBack);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", onResize);
      viewport.removeEventListener("scroll", putBack);
    };
  }

  //? An overlay is drawn beside the frame and keeps its place as the keys come, so Safari's own move serves its fields.
  static #isInOverlay(field: Element | null) {
    return !!field && field !== document.body && !field.closest(".akan-csr-frame");
  }

  #reveal() {
    const [box, field] = [this.#boxOf(), document.activeElement];
    if (!box || !field || field === box || !box.contains(field)) return;
    const [shown, at] = [box.getBoundingClientRect(), field.getBoundingClientRect()];
    if (at.top < shown.top || at.bottom > shown.bottom) field.scrollIntoView({ block: "center" });
  }
}
