//? On the error itself: a page's first script and its stores are separate bundles, which share no module state.
const answeredMark = Symbol.for("akan.answeredFailure");

/** Marks a failure whose user an action has already told: rejected again with nobody left to catch, it is reported no more. */
export const markAnswered = (error: unknown) => {
  if (typeof error === "object" && error) Reflect.defineProperty(error, answeredMark, { value: true });
};

export const isAnswered = (error: unknown) => typeof error === "object" && !!error && answeredMark in error;

const hearUnhandled = (event: PromiseRejectionEvent) => {
  if (!isAnswered(event.reason)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
};

//? Called by a page's first script: Chromium runs window listeners in the order they were added, capture or not, so an
//? app's own error reporter is spared only by a listener added before it.
export const quietAnswered = () => {
  window.addEventListener("unhandledrejection", hearUnhandled);
};
