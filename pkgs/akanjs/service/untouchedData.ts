import { sanitizeJson } from "akanjs/document";
import { stableStringify } from "../common/stableHash";

/** The fields an update's caller left as they were: its hooks see them, and only one that a hook changed is written. */
export class UntouchedData {
  //? As text and before the hooks run, as one may change a nested value in place.
  readonly #given: Map<string, string>;

  constructor(data: object, untouched: readonly string[] = []) {
    const fields = data as Record<string, unknown>;
    this.#given = new Map(untouched.map((field) => [field, UntouchedData.#textOf(fields[field])]));
  }

  leaveOutOf<Input extends object | undefined>(input: Input): Input {
    if (!this.#given.size || !input) return input;
    return Object.fromEntries(
      Object.entries(input).filter(([field, value]) => this.#given.get(field) !== UntouchedData.#textOf(value)),
    ) as Input;
  }

  static #textOf(value: unknown) {
    return stableStringify(sanitizeJson(value));
  }
}
