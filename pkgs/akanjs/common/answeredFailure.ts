//? On the error itself: a page's first script and its stores are separate bundles, which share no module state.
const answeredMark = Symbol.for("akan.answeredFailure");

const hearUnhandled = (event: PromiseRejectionEvent) => {
  if (!AnsweredFailure.is(event.reason)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
};

//* A failure an action has already told its user of. A handler that awaits the action and does not catch rejects again
//* with the same error, on a promise of its own nobody holds, which the page would report as an uncaught error.
export class AnsweredFailure {
  static mark(error: unknown) {
    if (typeof error !== "object" || error === null) return;
    Reflect.defineProperty(error, answeredMark, { value: true });
    AnsweredFailure.listen();
  }

  static is(error: unknown) {
    return typeof error === "object" && error !== null && answeredMark in error;
  }

  //? Called by a page's first script too: Chromium runs window listeners in the order they were added, capture or not,
  //? so an app's own error reporter is spared only by a listener added before it.
  static listen() {
    if (typeof window !== "undefined") window.addEventListener("unhandledrejection", hearUnhandled);
  }
}
