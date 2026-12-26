/** Sets going again what React was about to do when Firefox put the page into its back-forward cache. */
export class FrozenWork {
  static readonly #loops = new Set<MessagePort>();

  //? Firefox drops a message that is under way while a page is put away; Chromium and WebKit deliver it once the page
  //? is back. React's scheduler posts `null` to itself for its next turn and nothing more until that has come, so the
  //? page would draw presses alone from then on. A scheduler that waits for no turn passes over the extra one.
  static watch() {
    if (!navigator.userAgent.includes("Firefox/")) return;
    const { postMessage } = MessagePort.prototype;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...sent: [message: unknown, options?: object]) {
      if (sent[0] === null) FrozenWork.#loops.add(this);
      Reflect.apply(postMessage, this, sent);
    };
    window.addEventListener("pageshow", ({ persisted }) => {
      if (persisted) for (const loop of FrozenWork.#loops) loop.postMessage(null);
    });
  }
}
