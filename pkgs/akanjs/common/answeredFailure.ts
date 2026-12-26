//? On the error itself: a page's first script and its stores are separate bundles, which share no module state.
const answeredMark = Symbol.for("akan.answeredFailure");

/** Marks a failure whose user an action has already told: rejected again with nobody left to catch, it is reported no more. */
export const markAnswered = (error: unknown) => {
  if (typeof error === "object" && error) Reflect.defineProperty(error, answeredMark, { value: true });
};

export const isAnswered = (error: unknown) => typeof error === "object" && !!error && answeredMark in error;

//? Of a failure that goes on to the error reports, but not to the person a second time.
const toldMark = Symbol.for("akan.toldFailure");

/** Marks a failure an action has told its user of, or left unsaid on purpose. */
export const markTold = (error: unknown) => {
  if (typeof error === "object" && error) Reflect.defineProperty(error, toldMark, { value: true });
};

export const isTold = (error: unknown) => typeof error === "object" && !!error && toldMark in error;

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
