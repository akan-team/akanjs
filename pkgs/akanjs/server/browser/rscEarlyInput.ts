import type { EarlyInputState } from "../shared/earlyInput";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const RETRY_MS = 100;
//? A boundary waits on its client chunk alone; one still dead after this long has failed, and a press made that long
//? ago would come as a surprise.
const LIFE_MS = 30_000;
//? React hydrates what one of these lands on, as it does for a click, and no page listens for a drag that never began.
const PROBE = "dragend";

const isField = (target: Element): target is Field => /^(?:INPUT|SELECT|TEXTAREA)$/.test(target.tagName);

//? React stops an event whose target it could not hydrate at the document, in the capture phase.
const reachesReact = (target: Element): boolean => {
  const root = document.documentElement;
  let reached = false;
  const note = () => {
    reached = true;
  };
  root.addEventListener(PROBE, note, true);
  target.dispatchEvent(new Event(PROBE, { bubbles: true }));
  root.removeEventListener(PROBE, note, true);
  return reached;
};

const setValue = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);

//? React takes what a field holds as it hydrates for the value it already knows, so it calls no `onChange` for it. The
//? field is read before hydration: a render an effect starts puts the state's old value back into it.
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
  const { value } = field;
  return () => {
    const tracker = (field as { _valueTracker?: { setValue: (known: string) => void } })._valueTracker;
    if (field.value !== value) setValue(field, value);
    tracker?.setValue(`${value} `);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
};

export class RscEarlyInput {
  readonly #early: EarlyInputState;
  readonly #startedAt = performance.now();
  #waiting = false;

  static hydrating(hydrate: () => unknown): void {
    const early = globalThis.__AKAN_EARLY_INPUT__;
    if (!early) return void hydrate();
    early.stop();
    const input = new RscEarlyInput(early);
    hydrate();
    input.#keepMissed();
    if (early.held.size) queueMicrotask(() => input.#replay());
  }

  private constructor(early: EarlyInputState) {
    this.#early = early;
  }

  #replay(): void {
    this.#waiting = false;
    const { held } = this.#early;
    const entries = [...held].map(([by, event]) => {
      const target = event.target as Element;
      return { by, event, target, change: isField(target) && event.type === "input" ? changeOf(target) : undefined };
    });
    for (const { by, event, target, change } of entries) {
      const age = performance.now() - Math.max(event.timeStamp, this.#startedAt);
      if (target.isConnected && age < LIFE_MS && !reachesReact(target)) continue;
      held.delete(by);
      if (!target.isConnected || age >= LIFE_MS) continue;
      if (change) change();
      else if (event.type === "submit") (target as HTMLFormElement).requestSubmit();
      else target.dispatchEvent(new MouseEvent("click", event as MouseEvent));
    }
    this.#retry();
  }

  #retry(): void {
    if (this.#waiting || !this.#early.held.size) return;
    this.#waiting = true;
    setTimeout(() => this.#replay(), RETRY_MS);
  }

  //? React drops a press on a boundary whose client chunk is still loading, and lets the browser submit its form. It has
  //? to have had the event first: the probe also makes it call `onSelect`, and a render that starts there before
  //? `onChange` puts the old value back into a field being typed in.
  #keepMissed(): void {
    const keep = (event: Event) => {
      if (!(event.target instanceof Element) || !event.isTrusted) return;
      if (event.type !== "submit" && !event.cancelBubble) return;
      if (reachesReact(event.target)) return;
      this.#early.keep(event);
      this.#retry();
    };
    const types = ["click", "input", "submit"];
    for (const type of types) document.addEventListener(type, keep, true);
    setTimeout(() => {
      for (const type of types) document.removeEventListener(type, keep, true);
    }, LIFE_MS);
  }
}
