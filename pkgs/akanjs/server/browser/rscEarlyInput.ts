import { reachesReact } from "../../webkit/reachesReact";
import { type EarlyInputState, pressedControls } from "../shared/earlyInput";
import { KeptText } from "./keptText";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const RETRY_MS = 100;
//? A boundary waits on its client chunk alone; one still dead after this long has failed, and a press made that long
//? ago would come as a surprise.
const LIFE_MS = 30_000;

const isField = (target: Element): target is Field => /^(?:INPUT|SELECT|TEXTAREA)$/.test(target.tagName);

const isText = (field: Field): field is HTMLInputElement | HTMLTextAreaElement =>
  !/^(?:select-one|select-multiple|checkbox|radio|file)$/.test(field.type);

const isSameRadioGroup = (one: Element, other: Field): boolean =>
  one instanceof HTMLInputElement &&
  [one.type, other.type].every((type) => type === "radio") &&
  one.name === other.name &&
  one.form === other.form;

const trackerOf = (field: Field) => (field as { _valueTracker?: { setValue: (known: string) => void } })._valueTracker;

const setValue = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);

//? A date, a range or a color can hold a value its markup does not spell, so an element of the same markup is asked.
const drawnValueOf = (field: HTMLInputElement): string => {
  const drawn = document.createElement("input");
  for (const name of ["type", "min", "max", "step", "value"]) {
    const given = field.getAttribute(name);
    if (given !== null) drawn.setAttribute(name, given);
  }
  return drawn.value;
};

//? A file is left out: a field that uploads what is picked would send it a second time.
const isAsDrawn = (field: Field): boolean => {
  if (field instanceof HTMLTextAreaElement) return field.value === field.defaultValue;
  if (field instanceof HTMLSelectElement) {
    const options = [...field.options];
    const marked = options.filter((option) => option.defaultSelected);
    const drawn = marked.length || field.multiple ? marked : options.filter((option) => !option.disabled).slice(0, 1);
    return drawn.length === field.selectedOptions.length && drawn.every((option) => option.selected);
  }
  if (field.type === "file") return true;
  if (field.type === "radio") return !field.checked || field.defaultChecked;
  if (field.type === "checkbox") return field.checked === field.defaultChecked;
  return field.value === field.defaultValue || field.value === drawnValueOf(field);
};

//? React takes what a field holds as it hydrates for the value it already knows, so it calls no `onChange` for it. A
//? page that joined what was typed to a draft it kept has it already.
const changeOf = (field: Field): (() => void) => {
  if (field instanceof HTMLSelectElement) {
    const picked = new Set([...field.selectedOptions].map((option) => option.index));
    return () => {
      for (const option of field.options) option.selected = picked.has(option.index);
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
  }
  if (field instanceof HTMLInputElement && /^(?:checkbox|radio)$/.test(field.type)) {
    const { checked } = field;
    return () => {
      field.checked = !checked;
      field.click();
    };
  }
  if (field.type === "file") return () => field.dispatchEvent(new Event("change", { bubbles: true }));
  const { value, defaultValue: drawn } = field;
  return () => {
    const isJoined = field.value !== drawn && field.value.includes(value);
    if (field.value !== value && !isJoined) setValue(field, value);
    trackerOf(field)?.setValue(`${field.value} `);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
};

export class RscEarlyInput {
  readonly #early: EarlyInputState;
  readonly #startedAt = performance.now();
  //? Read as the person types: a part that comes to life later renders its empty state over the field at once.
  readonly #changes = new WeakMap<Event, () => void>();
  readonly #restored = new WeakSet<Field>();
  #waiting = false;

  static hydrating(hydrate: () => unknown): void {
    const early = globalThis.__AKAN_EARLY_INPUT__;
    if (!early) return void hydrate();
    early.stop();
    const input = new RscEarlyInput(early);
    const [arrival] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    const isReturn = arrival?.type === "reload" || arrival?.type === "back_forward";
    if (isReturn) input.#keepRestored();
    hydrate();
    input.#keepMissed();
    if (early.held.size) queueMicrotask(() => void input.#replay());
    if (!isReturn) return;
    const onShown = () => {
      input.#keepRestored();
      void input.#replay();
    };
    addEventListener("pageshow", onShown, { once: true });
  }

  private constructor(early: EarlyInputState) {
    this.#early = early;
    for (const event of early.held.values()) this.#noteChange(event);
  }

  //? What a field held before a reload or a way back, Firefox puts back as it reads the page and Chrome as it shows it.
  //? No event tells of it, and the person sees a form filled in that the page takes for empty.
  #keepRestored(): void {
    for (const field of document.querySelectorAll<Field>("input,select,textarea")) {
      if (this.#restored.has(field) || this.#early.held.has(field) || isAsDrawn(field)) continue;
      this.#restored.add(field);
      const event = Object.defineProperty(new Event("input"), "target", { value: field });
      this.#early.held.set(field, event);
      this.#noteChange(event);
    }
  }

  #noteChange(event: Event): void {
    const { target } = event;
    if (event.type !== "input" || !(target instanceof Element) || !isField(target)) return;
    this.#restored.add(target);
    if (isText(target)) KeptText.hold(target);
    //? A box back at what was drawn has nothing to tell, nor has a radio button once another of its group is picked.
    else if (/^(?:checkbox|radio)$/.test(target.type))
      for (const by of this.#early.held.keys())
        if ((by === target || isSameRadioGroup(by, target)) && isAsDrawn(by as Field)) this.#early.held.delete(by);
    this.#changes.set(event, changeOf(target));
  }

  async #replay(): Promise<void> {
    this.#waiting = false;
    await this.#handOver();
    this.#retry();
  }

  //? A press on what is pressed `next` is left out: the two count as one.
  async #handOver(next?: Element): Promise<void> {
    for (const [by, event] of [...this.#early.held]) {
      if (next && event.type !== "input" && by.contains(next)) continue;
      this.#deliver(by, event);
      //? React draws what a press changed in a microtask after it: without one, a save would send the form from before.
      await null;
    }
  }

  #deliver(by: Element, event: Event): void {
    if (this.#early.held.get(by) !== event) return;
    const target = event.target as Element;
    const isDue = target.isConnected && performance.now() - Math.max(event.timeStamp, this.#startedAt) < LIFE_MS;
    if (isDue && !reachesReact(target)) return;
    if (isDue && event.type !== "input") this.#forgetPresses(event);
    this.#early.held.delete(by);
    if (event.type === "input") KeptText.release(target as HTMLInputElement);
    if (!isDue) return;
    if (event.type === "input") return this.#changes.get(event)?.();
    if (event.type === "submit") (target as HTMLFormElement).requestSubmit();
    else target.dispatchEvent(new MouseEvent("click", event));
  }

  //? The person went on to what did answer: a press from before it would act on a page they no longer expect it on, or
  //? count the same control twice.
  #forgetPresses(answered: Event): void {
    for (const [by, event] of this.#early.held) {
      if (event === answered) return;
      if (event.type !== "input") this.#early.held.delete(by);
    }
  }

  #forgetChange(field: Field): void {
    this.#early.held.delete(field);
    KeptText.release(field as HTMLInputElement);
  }

  #leaveToReact(field: Field): void {
    this.#restored.add(field);
    if (this.#early.held.get(field)?.type !== "input" || /^(?:checkbox|radio)$/.test(field.type)) return;
    this.#forgetChange(field);
    trackerOf(field)?.setValue(`${field.value} `);
  }

  #isPress({ type, target }: Event): boolean {
    if (type !== "click" || !(target instanceof Element)) return false;
    return !!target.closest(pressedControls) || [...this.#early.held.keys()].some((by) => by.contains(target));
  }

  #retry(): void {
    if (this.#waiting || !this.#early.held.size) return;
    this.#waiting = true;
    setTimeout(() => void this.#replay(), RETRY_MS);
  }

  //? React drops a press on a boundary whose client chunk is still loading, and lets the browser submit its form. It has
  //? to have had the event first: the probe also makes it call `onSelect`, and a render that starts there before
  //? `onChange` puts the old value back into a field being typed in.
  #keepMissed(): void {
    const keep = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      //? A password manager fills a field in by script.
      if (!event.isTrusted && event.type !== "input") return;
      if (event.type !== "submit" && !event.cancelBubble) {
        if (event.type === "input") this.#leaveToReact(event.target as Field);
        else if (this.#isPress(event)) this.#forgetPresses(event);
        return;
      }
      if (reachesReact(event.target)) return;
      this.#early.keep(event);
      this.#noteChange(event);
      this.#retry();
    };
    //? Before the click, which has ticked its box already: a page drawn again there takes the tick back. And not as the
    //? button goes down, where a page that grows moves what is pressed from under the pointer.
    const beforeNext = (event: Event) => {
      const { target, type } = event;
      if (!(target instanceof Element)) return;
      const own = this.#early.held.get(target);
      if (type === "mouseup" || ["Enter", " "].includes((event as KeyboardEvent).key)) void this.#handOver(target);
      else if (own?.type === "input") this.#deliver(target, own);
      //? React writes a textarea's own text anew each time it tries its part, and so over the first letter as it comes.
      if (type !== "beforeinput" || !(target instanceof HTMLTextAreaElement)) return;
      if (reachesReact(target)) KeptText.release(target);
      else KeptText.hold(target);
    };
    //? React hears a field being left as well, and would tell of the text that is still to be handed over.
    const onLeft = ({ target }: Event) => {
      const isHeld = target instanceof Element && this.#early.held.get(target)?.type === "input";
      if (isHeld && isField(target) && isText(target)) trackerOf(target)?.setValue(target.value);
    };
    const onReset = ({ target }: Event) => {
      for (const [by, event] of this.#early.held)
        if (event.type === "input" && (by as Field).form === target) this.#forgetChange(by as Field);
    };
    //? WebKit drops a letter whose field is written to in its `beforeinput`; a dictated or pasted text has no `keydown`.
    const listeners = [
      ...["click", "input", "submit"].map((type) => [type, keep] as const),
      ...["mouseup", "keydown", "beforeinput"].map((type) => [type, beforeNext] as const),
      ["change", onLeft] as const,
      ["reset", onReset] as const,
    ];
    for (const [type, listener] of listeners) document.addEventListener(type, listener, true);
    setTimeout(() => {
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, true);
    }, LIFE_MS);
  }
}
