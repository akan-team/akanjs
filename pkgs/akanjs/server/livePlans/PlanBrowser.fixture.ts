/** The part of a browser the client asks about a tab: whether it is shown, and whether the line is back. */
export class PlanBrowser {
  static readonly #window = Object.assign(new EventTarget(), { location: new URL("http://localhost/") });
  static readonly #document = Object.assign(new EventTarget(), { visibilityState: "visible", cookie: "" });

  static install() {
    Object.assign(globalThis, { window: PlanBrowser.#window, document: PlanBrowser.#document });
  }

  static remove() {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  }

  static show(isShown: boolean) {
    PlanBrowser.#document.visibilityState = isShown ? "visible" : "hidden";
    PlanBrowser.#document.dispatchEvent(new Event("visibilitychange"));
  }

  static lineIsBack() {
    PlanBrowser.#window.dispatchEvent(new Event("online"));
  }
}
