import { isComposingKey } from "./composingKey";
import { isAndroidBrowser } from "./isAndroidBrowser";

interface OpenSurface {
  close: () => void;
  takesBack: boolean;
}

interface BackWatcher {
  onclose: (() => void) | null;
  destroy: () => void;
}

const createBackWatcher = () => {
  const { CloseWatcher } = globalThis as { CloseWatcher?: new () => BackWatcher };
  //? On a desktop the watcher hears Escape and never Back, and it would hear the Escape an input method spends.
  return CloseWatcher && isAndroidBrowser() ? new CloseWatcher() : null;
};

/**
 * The surfaces open on the page (dialogs, sheets, confirms), newest last. Escape and Android's back button, in an app
 * and in Chrome, close the newest one only: per-component listeners would all hear one key and close nested surfaces together.
 */
export class OpenSurfaces {
  static readonly #stack: OpenSurface[] = [];
  static readonly #listeners = new Set<() => void>();
  static #backWatcher: BackWatcher | null = null;

  //? `takesBack: false` for a hint that shows by itself (a tooltip on a focused button): a tap focuses the button on
  //? Android, so its tooltip would otherwise swallow the next back press and keep back from the system.
  static open(close: () => void, { takesBack = true }: { takesBack?: boolean } = {}) {
    const surface: OpenSurface = { close, takesBack };
    OpenSurfaces.#stack.push(surface);
    if (OpenSurfaces.#stack.length === 1) OpenSurfaces.#hear();
    OpenSurfaces.#notify();
    return () => {
      const index = OpenSurfaces.#stack.lastIndexOf(surface);
      if (index !== -1) OpenSurfaces.#stack.splice(index, 1);
      if (OpenSurfaces.#stack.length === 0) OpenSurfaces.#stopHearing();
      OpenSurfaces.#notify();
    };
  }

  static closeForBack() {
    const newest = OpenSurfaces.#stack.findLast((surface) => surface.takesBack);
    newest?.close();
    return !!newest;
  }

  static takesBack() {
    return OpenSurfaces.#stack.some((surface) => surface.takesBack);
  }

  static listen(listener: () => void) {
    OpenSurfaces.#listeners.add(listener);
    return () => {
      OpenSurfaces.#listeners.delete(listener);
    };
  }

  static #hear() {
    window.addEventListener("keydown", OpenSurfaces.#onKeyDown);
    //? Chrome gives no later page of the tab its Back once a page was left with a watcher in place.
    window.addEventListener("pagehide", OpenSurfaces.#dropBackWatcher);
    window.addEventListener("pageshow", OpenSurfaces.#watchBack);
  }

  static #stopHearing() {
    window.removeEventListener("keydown", OpenSurfaces.#onKeyDown);
    window.removeEventListener("pagehide", OpenSurfaces.#dropBackWatcher);
    window.removeEventListener("pageshow", OpenSurfaces.#watchBack);
  }

  static #dropBackWatcher = () => {
    OpenSurfaces.#backWatcher?.destroy();
    OpenSurfaces.#backWatcher = null;
  };

  static #watchBack = () => {
    if (!OpenSurfaces.takesBack()) {
      OpenSurfaces.#dropBackWatcher();
      return;
    }
    if (OpenSurfaces.#backWatcher) return;
    const watcher = createBackWatcher();
    if (!watcher) return;
    OpenSurfaces.#backWatcher = watcher;
    //? One press spends a watcher. The next comes with the next change of the stack only, so that a dialog that will
    //? not close cannot keep a person from leaving the page.
    watcher.onclose = () => {
      OpenSurfaces.#backWatcher = null;
      OpenSurfaces.closeForBack();
    };
  };

  static #notify() {
    OpenSurfaces.#watchBack();
    for (const listener of OpenSurfaces.#listeners) listener();
  }

  static #onKeyDown = (event: KeyboardEvent) => {
    const newest = OpenSurfaces.#stack.at(-1);
    if (event.key !== "Escape" || isComposingKey(event) || event.defaultPrevented || !newest) return;
    event.preventDefault();
    newest.close();
  };
}
