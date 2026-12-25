import type { MouseEvent } from "react";

//? What a click on these does is the browser's own, and a prevented click takes it back. It follows no link around them.
const ownDoing =
  "a[href], label, summary, input:is([type='checkbox'], [type='radio'], [type='file'], [type='color']), :is(video, audio)[controls], [popovertarget], [commandfor]";

const hasOwnDoing = (element: Element) =>
  element.matches(ownDoing) ||
  (element.matches("button:not([type='button']), input:is([type='submit'], [type='reset'], [type='image'])") &&
    !!(element as HTMLButtonElement).form);

/** A click that a control inside a link keeps for itself, which the browser would follow the link's address for. */
export class InnerControl {
  static readonly #reached = new WeakSet<Event>();

  /** Told as the click reaches the link's own handler. */
  static letGo({ nativeEvent }: MouseEvent) {
    InnerControl.#reached.add(nativeEvent);
  }

  /** Told in the capture phase, before any control inside has heard the click. */
  static watch({ currentTarget: link, nativeEvent }: MouseEvent) {
    const { target, currentTarget: root } = nativeEvent;
    if (!root || !(target instanceof Element) || !link.contains(target)) return;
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
      if (event === nativeEvent && event.cancelBubble && !InnerControl.#reached.has(event)) event.preventDefault();
    };
    for (const node of heardBy) node.addEventListener("click", settle);
    setTimeout(() => {
      for (const node of heardBy) node.removeEventListener("click", settle);
    });
  }
}
