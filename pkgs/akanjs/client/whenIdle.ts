//? Safari has no requestIdleCallback, nor has an old Android WebView: a fixed moment there.
export const whenIdle = (run: () => void) =>
  void (typeof requestIdleCallback === "function" ? requestIdleCallback(run) : setTimeout(run, 200));
