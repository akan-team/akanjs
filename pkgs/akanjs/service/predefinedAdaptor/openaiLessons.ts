import { createHash } from "node:crypto";
import type { AgentWireMessage } from "./llm.adaptor";
import type { OpenaiMend } from "./openaiKept";

//? The form a provider took a conversation in after refusing it, for as long as that one goes on. Never for the model:
//? a refusal is about one history, and what it taught would leave the reasoning out of everybody else's.
export class OpenaiLessons {
  static readonly #limit = 2_000;
  readonly #learned = new Map<string, OpenaiMend>();

  of(model: string, messages: readonly AgentWireMessage[]): OpenaiMend | undefined {
    if (!this.#learned.size) return undefined;
    const name = OpenaiLessons.#namesOf(model, messages).findLast((known) => this.#learned.has(known));
    const mend = name && this.#learned.get(name);
    if (!name || !mend) return undefined;
    this.#keep(name, mend);
    return mend;
  }

  learn(model: string, messages: readonly AgentWireMessage[], mend: OpenaiMend) {
    const name = OpenaiLessons.#namesOf(model, messages).at(-1);
    if (name) this.#keep(name, mend);
  }

  #keep(name: string, mend: OpenaiMend) {
    this.#learned.delete(name);
    this.#learned.set(name, mend);
    const oldest = this.#learned.keys().next().value;
    if (this.#learned.size > OpenaiLessons.#limit && oldest) this.#learned.delete(oldest);
  }

  //? One name for the answers up to each, so a history that grew still carries the name it was refused under.
  static #namesOf(model: string, messages: readonly AgentWireMessage[]): string[] {
    const hash = createHash("sha256").update(JSON.stringify(model));
    return messages.flatMap(({ role, text, toolCalls, providerContent }) => {
      if (role !== "assistant") return [];
      hash.update(JSON.stringify([text ?? "", toolCalls?.map(({ id }) => id) ?? [], providerContent?.content ?? null]));
      return [hash.copy().digest("hex")];
    });
  }
}
