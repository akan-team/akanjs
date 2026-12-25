export interface VisibleIntervalPage extends Pick<Document, "addEventListener" | "removeEventListener"> {
  readonly visibilityState: DocumentVisibilityState;
}

//? A tick that fell due while the page was hidden is made up for the moment the page is looked at again.
export const startVisibleInterval = (onTick: () => void, delayMs: number, page: VisibleIntervalPage) => {
  let isDue = false;
  const tick = () => {
    isDue = page.visibilityState === "hidden";
    if (!isDue) onTick();
  };
  const follow = () => {
    if (isDue) tick();
  };
  const timer = setInterval(tick, delayMs);
  page.addEventListener("visibilitychange", follow);
  return () => {
    clearInterval(timer);
    page.removeEventListener("visibilitychange", follow);
  };
};
