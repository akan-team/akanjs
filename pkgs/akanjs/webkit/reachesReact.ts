//? React hydrates what one of these lands on, as it does for a click, and no page listens for a drag that never began.
const PROBE = "dragend";
//? What React's own scripts keep a late part in until they put it in its place.
const ARRIVING = '[hidden][id^="S:"]';

//? React stops an event whose target it could not hydrate at the root, in the capture phase.
export const reachesReact = (target: Element): boolean => {
  if (target.closest(ARRIVING)) return false;
  let reached = false;
  const note = () => {
    reached = true;
  };
  target.addEventListener(PROBE, note, true);
  target.dispatchEvent(new Event(PROBE, { bubbles: true }));
  target.removeEventListener(PROBE, note, true);
  return reached;
};
