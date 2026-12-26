//? `checkVisibility` needs Safari 17.4; before it, a box of its own and the inherited `visibility` tell the same.
export const isShown = (element: Element): boolean =>
  element.checkVisibility?.({ visibilityProperty: true }) ??
  (element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible");
