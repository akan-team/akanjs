import { matches, nameOf, roleOf, textOf } from "./accessible";

const called = (el: Element) => `${roleOf(el) ?? `<${el.localName}>`} "${nameOf(el)}"`;

const assertUsable = (el: Element, verb: string) => {
  if (!el.isConnected) throw new Error(`Cannot ${verb} the ${called(el)}: it is no longer on the screen.`);
  if (el.matches(":disabled, [aria-disabled='true']"))
    throw new Error(`Cannot ${verb} the ${called(el)}: it is disabled.`);
};

const click = (el: Element, detail: number) =>
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail }));

/** What a person does with a pointer and a keyboard, as the events a browser sends for it. */
export const gestures = {
  press: (el: Element) => {
    assertUsable(el, "press");
    const init = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }));
    if (el.dispatchEvent(new MouseEvent("mousedown", init))) (el as HTMLElement).focus?.();
    el.dispatchEvent(new PointerEvent("pointerup", { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }));
    el.dispatchEvent(new MouseEvent("mouseup", init));
    click(el, 1);
  },

  type: (el: Element, text: string) => {
    assertUsable(el, "type into");
    if (el instanceof HTMLSelectElement) {
      const option = [...el.options].find((each) => matches(textOf(each), text) || each.value === text);
      if (!option)
        throw new Error(`The ${called(el)} has no option "${text}", only ${[...el.options].map(textOf).join(", ")}.`);
      el.value = option.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
      throw new Error(`Cannot type into the ${called(el)}: it is no field.`);
    if (el.readOnly) throw new Error(`Cannot type into the ${called(el)}: it is read-only.`);
    el.focus();
    //? React keeps a setter of its own on the element, and takes a value written through it for one it already knows.
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, text);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
  },

  key: (el: Element, key: string) => {
    assertUsable(el, `press ${key} on`);
    (el as HTMLElement).focus?.();
    const init = { key, bubbles: true, cancelable: true, composed: true };
    const isAllowed = el.dispatchEvent(new KeyboardEvent("keydown", init));
    const isButton = el.matches("button, summary, input[type='button'], input[type='submit'], input[type='reset']");
    if (isAllowed && key === "Enter") {
      if (isButton || el.matches("a[href]")) click(el, 0);
      else if (el instanceof HTMLInputElement) el.form?.requestSubmit();
    }
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    if (isAllowed && key === " " && (isButton || el.matches("input[type='checkbox'], input[type='radio']")))
      click(el, 0);
  },
};
