export interface FieldFocusOption {
  caret?: "end" | "start" | "all" | "keep";
  preventScroll?: boolean;
  /** How long, in ms, a field not yet on screen is waited for. 0 gives up at once. */
  within?: number;
}

const FIELD_SELECTOR = [
  "input:not([type=hidden])",
  "textarea",
  "select",
  '[contenteditable]:not([contenteditable="false"])',
  "[tabindex]:not([tabindex='-1'])",
].join(", ");
const DEFAULT_WITHIN_MS = 1000;
const WATCHED_ATTRIBUTES = ["data-akan-focus", "data-akan-action", "hidden", "inert", "disabled", "style", "class"];

/**
 * Focuses a field by name inside the call that asked for it. iOS WebKit opens the keyboard only for a focus made while
 * the tap is still being handled, so a focus left to an effect after the state change can leave the keys down. A field
 * not on screen yet gets the focus through a hidden stand-in field, which raises the keys during the tap and hands them
 * over once the field appears.
 * @internal
 */
export class FieldFocus {
  static #pending: (() => void) | null = null;

  static focus(name: string, option: FieldFocusOption = {}): boolean {
    if (typeof document === "undefined" || !name) return false;
    FieldFocus.#pending?.();
    const field = FieldFocus.find(name);
    if (field) {
      FieldFocus.#land(field, option);
      return true;
    }
    FieldFocus.#await(name, option);
    return false;
  }

  static find(name: string): HTMLElement | null {
    //? Compared, not selected: a name holding a space or quote escapes to a selector some engines reject with a throw.
    const named = [...document.querySelectorAll<HTMLElement>("[data-akan-focus], [data-akan-action]")].filter(
      (element) => element.dataset.akanFocus === name || element.dataset.akanAction === name,
    );
    for (const element of named) {
      const field = element.matches(FIELD_SELECTOR) ? element : element.querySelector<HTMLElement>(FIELD_SELECTOR);
      if (field && FieldFocus.#isUsable(field)) return field;
    }
    return null;
  }

  static #isUsable(field: HTMLElement) {
    if (field.closest("[hidden], [inert]")) return false;
    if ((field as HTMLInputElement).disabled) return false;
    return typeof field.checkVisibility === "function" ? field.checkVisibility() : true;
  }

  static #land(field: HTMLElement, { caret = "end", preventScroll = false }: FieldFocusOption) {
    field.focus({ preventScroll });
    if (caret === "keep") return;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      const end = field.value.length;
      try {
        if (caret === "all") field.setSelectionRange(0, end);
        else field.setSelectionRange(caret === "start" ? 0 : end, caret === "start" ? 0 : end);
      } catch {
        //? An email or number input has no selection API and throws; the focus itself stands.
      }
      return;
    }
    if (!field.isContentEditable) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(field);
    if (caret !== "all") range.collapse(caret === "start");
    selection.removeAllRanges();
    selection.addRange(range);
  }

  static #await(name: string, option: FieldFocusOption) {
    const within = option.within ?? DEFAULT_WITHIN_MS;
    if (within <= 0) return;
    const standIn = document.createElement("input");
    standIn.tabIndex = -1;
    standIn.setAttribute("aria-hidden", "true");
    standIn.setAttribute("data-akan-focus-stand-in", name);
    //? iOS zooms the page into a focused field whose text is under 16px.
    standIn.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px;pointer-events:none;";
    document.body.append(standIn);
    standIn.focus({ preventScroll: true });

    let isDone = false;
    const finish = () => {
      if (isDone) return;
      isDone = true;
      observer.disconnect();
      clearTimeout(timer);
      standIn.removeEventListener("blur", onBlur);
      if (document.activeElement === standIn) standIn.blur();
      standIn.remove();
      if (FieldFocus.#pending === finish) FieldFocus.#pending = null;
    };
    const observer = new MutationObserver(() => {
      const field = FieldFocus.find(name);
      if (!field) return;
      //? Focus moves straight from the stand-in to the field, so the keys stay up; removing the stand-in first drops them.
      FieldFocus.#land(field, option);
      finish();
    });
    const onBlur = () => queueMicrotask(finish);
    const timer = setTimeout(finish, within);
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: WATCHED_ATTRIBUTES });
    standIn.addEventListener("blur", onBlur);
    FieldFocus.#pending = finish;
  }
}

export const focusField = (name: string, option?: FieldFocusOption) => FieldFocus.focus(name, option);
