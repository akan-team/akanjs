export type PreviewStep = { action: "click"; selector: string } | { action: "type"; selector: string; text: string };

export interface PreviewStepView {
  readonly loading: boolean;
  evaluate(expression: string): Promise<unknown>;
  click(selector: string, options: { timeout: number }): Promise<void>;
  type(text: string): Promise<void>;
  press(key: string): Promise<void>;
}

type TargetState = "ready" | "missing" | "invalid" | "hidden" | "disabled" | "unhydrated" | "covered";

export class PreviewStepRunner {
  static readonly pollMs = 100;
  static readonly answerMs = 2_000;
  static readonly #reasons: Record<Exclude<TargetState, "ready">, string> = {
    missing: "no element matches the selector",
    invalid: "it is not a valid CSS selector",
    hidden: "the element is there but not visible",
    disabled: "the element is disabled",
    unhydrated: "the element is drawn but React has not hydrated it, so it would ignore the action",
    covered: "another element covers it",
  };

  readonly #view: PreviewStepView;
  readonly #deadline: number;
  readonly #settleMs: number;
  #unanswered: Promise<unknown> = Promise.resolve();

  constructor(view: PreviewStepView, { deadline, settleMs }: { deadline: number; settleMs: number }) {
    this.#view = view;
    this.#deadline = deadline;
    this.#settleMs = settleMs;
  }

  async run(steps: PreviewStep[], waitFor?: string) {
    const done = await this.#runAll(steps, waitFor);
    //? A view refuses a second evaluate while one is pending, and the bound may have left one behind.
    await Promise.race([this.#unanswered, Bun.sleep(PreviewStepRunner.answerMs)]);
    return done;
  }

  async #runAll(steps: PreviewStep[], waitFor?: string) {
    const visited: string[] = [];
    for (const [idx, step] of steps.entries()) {
      const name = `step ${idx + 1} of ${steps.length}, ${step.action} ${JSON.stringify(step.selector)}`;
      try {
        await this.#waitFor(step.selector, PreviewStepRunner.stateExpression(step.selector));
        await this.#act(step);
      } catch (error) {
        return { visited, error: `${name}: ${error instanceof Error ? error.message : String(error)}` };
      }
      await this.#settle();
      const href = await this.#evaluate("location.href").catch(() => null);
      if (typeof href === "string") visited.push(href);
    }
    if (!waitFor) return { visited, error: null };
    const found = `(() => { try { return document.querySelector(${JSON.stringify(waitFor)}) ? "ready" : "missing"; } catch { return "invalid"; } })()`;
    try {
      await this.#waitFor(waitFor, found);
      //? What the steps brought up has only just mounted: its effects have yet to throw.
      await this.#settle();
      return { visited, error: null };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { visited, error: `after the steps, waiting for ${JSON.stringify(waitFor)}: ${reason}` };
    }
  }

  async #waitFor(selector: string, expression: string) {
    let state: TargetState = "missing";
    for (;;) {
      //? A step that navigates tears the document down under an evaluate, which the next poll answers.
      state = (await this.#evaluate(expression).catch(() => state)) as TargetState;
      if (state === "ready") return;
      if (state === "invalid" || Date.now() >= this.#deadline) throw new Error(PreviewStepRunner.#reasons[state]);
      await Bun.sleep(PreviewStepRunner.pollMs);
    }
  }

  async #act(step: PreviewStep) {
    try {
      await this.#within(this.#view.click(step.selector, { timeout: this.#left() }));
    } catch (error) {
      throw new Error(`the click failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (step.action === "click") return;
    //? Typed text goes to whatever holds the focus, and is dropped without an error when that takes none.
    if ((await this.#evaluate(PreviewStepRunner.focusExpression(step.selector))) !== true)
      throw new Error("the element takes no text: clicking it focused no text field or editable element");
    //? The click leaves the caret where it landed, which in a filled field is mid-text.
    await this.#within(this.#view.press("End"));
    await this.#within(this.#view.type(step.text));
  }

  async #settle() {
    await Bun.sleep(this.#settleMs);
    while (this.#view.loading && Date.now() < this.#deadline) await Bun.sleep(PreviewStepRunner.pollMs);
  }

  async #evaluate(expression: string) {
    const answer = this.#view.evaluate(expression);
    this.#unanswered = answer.catch(() => null);
    return await this.#within(answer);
  }

  #left() {
    return Math.max(1, this.#deadline - Date.now());
  }

  async #within<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("the page did not answer in time; an open alert() or a busy loop blocks it")),
        this.#left(),
      );
    });
    try {
      return await Promise.race([work, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  //? A server-rendered Akan page (`__RSC_CHUNKS__`) is visible before React attaches its handlers, which is when it
  //? writes `__reactFiber$…` on the nodes it took over.
  static stateExpression(selector: string) {
    return `(() => {
  let el;
  try { el = document.querySelector(${JSON.stringify(selector)}); } catch { return "invalid"; }
  if (!el) return "missing";
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height || getComputedStyle(el).visibility === "hidden") return "hidden";
  if (el.matches(':disabled, [aria-disabled="true"]')) return "disabled";
  let node = el;
  while (node && !Object.keys(node).some((key) => key.startsWith("__reactFiber$"))) node = node.parentElement;
  if (self.__RSC_CHUNKS__ && !node) return "unhydrated";
  const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  return hit && el.contains(hit) ? "ready" : "covered";
})()`;
  }

  static focusExpression(selector: string) {
    return `(() => {
  const target = document.querySelector(${JSON.stringify(selector)});
  const focused = document.activeElement;
  if (!target || !focused) return false;
  const textless = ["button", "checkbox", "color", "date", "datetime-local", "file", "image", "month", "radio", "range", "reset", "submit", "time", "week"];
  const editable = focused.isContentEditable || (focused.matches("textarea, input") && !focused.readOnly && !textless.includes(focused.type));
  return editable && (target.contains(focused) || focused.contains(target) || target.control === focused);
})()`;
  }
}
