import type { MouseEvent, MouseEventHandler } from "react";

//? What a click on these does is the browser's own, and a prevented click takes it back. It follows no link around them.
const ownDoing =
  "a[href], label, summary, input:is([type='checkbox'], [type='radio'], [type='file'], [type='color']), :is(video, audio)[controls], [popovertarget], [commandfor]";

const hasOwnDoing = (element: Element) =>
  element.matches(ownDoing) ||
  (element.matches("button:not([type='button']), input:is([type='submit'], [type='reset'], [type='image'])") &&
    !!(element as HTMLButtonElement).form);

//? React carries a click in a portal, a dialog's for one, up to the link it was opened from.
const isInside = ({ currentTarget, nativeEvent }: MouseEvent) => nativeEvent.composedPath().includes(currentTarget);

type Handler = MouseEventHandler<HTMLAnchorElement>;

/** The clicks a link takes: none that a control inside has stopped, and none in a dialog opened from it. */
export class LinkPress {
  static readonly #reached = new WeakSet<Event>();

  static of({ onClick, onClickCapture }: { onClick?: Handler; onClickCapture?: Handler }, follow?: Handler) {
    const handlers: { onClick: Handler; onClickCapture: Handler } = {
      onClickCapture: (event) => {
        onClickCapture?.(event);
        if (event.currentTarget.hasAttribute("href") && isInside(event)) LinkPress.#watch(event);
      },
      onClick: (event) => {
        LinkPress.#reached.add(event.nativeEvent);
        onClick?.(event);
        if (!event.defaultPrevented && isInside(event)) follow?.(event);
      },
    };
    return handlers;
  }

  /** Prevents the browser from following the address for a click that is stopped before it reaches the link. */
  static #watch({ currentTarget: link, nativeEvent }: MouseEvent) {
    const { target, currentTarget: root } = nativeEvent;
    if (!root || !(target instanceof Element)) return;
    const heardBy: EventTarget[] = [root];
    for (let at: Element | null = target; at && at !== link; at = at.parentElement) {
      if (hasOwnDoing(at)) return;
      heardBy.push(at);
    }
    if (nativeEvent.cancelBubble) {
      nativeEvent.preventDefault();
      return;
    }
    //? React calls every handler at its root, where this one comes after them; a listener of the DOM stops it below.
    const settle = (event: Event) => {
      if (event === nativeEvent && event.cancelBubble && !LinkPress.#reached.has(event)) event.preventDefault();
    };
    for (const node of heardBy) node.addEventListener("click", settle);
    setTimeout(() => {
      for (const node of heardBy) node.removeEventListener("click", settle);
    });
  }
}
