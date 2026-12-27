//? React hydrates what one of these lands on, as it does for a click, and no page listens for a drag that never began.
const PROBE = "dragend";

//? React stops an event whose target it could not hydrate at the document, in the capture phase.
export const reachesReact = (target: Element): boolean => {
  const root = document.documentElement;
  let reached = false;
  const note = (event: Event) => {
    reached = true;
    event.stopPropagation();
  };
  root.addEventListener(PROBE, note, true);
  target.dispatchEvent(new Event(PROBE));
  root.removeEventListener(PROBE, note, true);
  return reached;
};
