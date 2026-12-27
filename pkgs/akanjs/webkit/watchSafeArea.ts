//? The insets change with every frame the address bar moves; a page laid out again each time would jerk as it scrolls.
const settledAfter = 150;

/**
 * Calls `onSettled` once the browser's safe area has stopped changing. Chrome on Android sends no `resize` for the
 * last change of a page that loads with its address bar in view, so the insets themselves are watched.
 */
export const watchSafeArea = (onSettled: () => void) => {
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;width:env(safe-area-inset-top);height:env(safe-area-inset-bottom)";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(onSettled, settledAfter);
  });
  document.documentElement.appendChild(probe);
  observer.observe(probe);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    probe.remove();
  };
};
