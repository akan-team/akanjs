//? React hydrates what one of these lands on, as it does for a click, and no page listens for a drag that never began.
const PROBE = "dragend";

//? React's own scripts keep a late part in a hidden element of such an id until they put it in its place.
const isArriving = (target: Element): boolean => {
  const kept = target.closest("[hidden]");
  if (!kept) return false;
  return kept.id.startsWith("S:") || (!!kept.parentElement && isArriving(kept.parentElement));
};

//? React stops an event whose target it could not hydrate at the root, in the capture phase.
export const reachesReact = (target: Element): boolean => {
  if (isArriving(target)) return false;
  let reached = false;
  const note = () => {
    reached = true;
  };
  target.addEventListener(PROBE, note, true);
  target.dispatchEvent(new Event(PROBE, { bubbles: true }));
  target.removeEventListener(PROBE, note, true);
  return reached;
};
