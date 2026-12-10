import type { CodeAgentEventBody, CodeAgentInputOrigin } from "akanjs/common";

// The engine echoes an input as a user message with no word of who sent it, so the sender is kept here until then.
export class CodeAgentInputs {
  readonly #pending: { text: string; origin: CodeAgentInputOrigin }[] = [];

  /** Call before the input reaches the engine; the returned function withdraws one the engine refused. */
  add(text: string, origin: CodeAgentInputOrigin) {
    const input = { text, origin };
    this.#pending.push(input);
    return () => {
      const at = this.#pending.indexOf(input);
      if (at >= 0) this.#pending.splice(at, 1);
    };
  }

  // A turn's cause is read without taking it: the echo that follows in the same turn takes it.
  stamp(body: CodeAgentEventBody): CodeAgentEventBody {
    if (body.type === "turn_start") return { ...body, cause: this.#pending[0]?.origin ?? { kind: "system" } };
    if (body.type === "message" && body.role === "user") return { ...body, origin: this.#take(body.text) };
    return body;
  }

  // The engine echoes inputs in the order it took them, so the oldest one with this text is the one echoed.
  #take(text: string): CodeAgentInputOrigin {
    const exact = this.#pending.findIndex((input) => input.text.trim() === text.trim());
    const at = exact >= 0 ? exact : this.#pending.findIndex((input) => text.includes(input.text.trim()));
    if (at < 0) return { kind: "system" };
    // Whatever sat before it was never echoed, and would name the cause of a later turn it did not open.
    return this.#pending.splice(0, at + 1).at(-1)?.origin ?? { kind: "system" };
  }
}
