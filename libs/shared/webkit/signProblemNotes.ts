import type { SignStep } from "@libs/shared/common";

//* The steps whose problem a screen shows in place. A step that failed where no note stands is told in a toast.
export class SignProblemNotes {
  static readonly #shownNums = new Map<SignStep, number>();

  static isShown(step: SignStep) {
    return !!SignProblemNotes.#shownNums.get(step);
  }

  static show(steps: SignStep[]) {
    SignProblemNotes.#count(steps, 1);
    return () => SignProblemNotes.#count(steps, -1);
  }

  static #count(steps: SignStep[], by: number) {
    for (const step of steps) SignProblemNotes.#shownNums.set(step, (SignProblemNotes.#shownNums.get(step) ?? 0) + by);
  }
}
