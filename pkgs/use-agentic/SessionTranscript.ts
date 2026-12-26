import type { ChatMessage, ToolCallRequest } from "./types";
import { Transcript } from "./wire/Transcript";

export class SessionTranscript {
  readonly #changed: () => void;
  #messages: ChatMessage[] = [];

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get messages(): readonly ChatMessage[] {
    return this.#messages;
  }

  append(message: ChatMessage) {
    this.#messages = [...this.#messages, message];
    this.#changed();
  }

  patch(patch: Partial<ChatMessage>) {
    const last = this.#messages[this.#messages.length - 1];
    if (!last) return;
    this.#messages = [...this.#messages.slice(0, -1), { ...last, ...patch }];
    this.#changed();
  }

  /** Recorded on the open assistant draft when there is one, so a failed turn reads as that turn failing. */
  fail(message: string, code?: string) {
    const failed = { error: message, ...(code ? { errorCode: code } : {}) };
    const last = this.#messages[this.#messages.length - 1];
    if (last?.role === "assistant" && !last.error) this.patch(failed);
    else this.append({ role: "assistant", ...failed });
  }

  /** Closes the calls a stopped turn never ran, so the pairing every provider dialect requires still holds. */
  close(calls: ToolCallRequest[]) {
    if (!calls.length) return;
    this.append({
      role: "tool",
      toolResults: calls.map((call) => ({ id: call.id, name: call.name, error: Transcript.unanswered })),
    });
  }

  replace(messages: ChatMessage[]) {
    this.#messages = messages;
  }

  dropDraft() {
    const draft = this.#messages[this.#messages.length - 1];
    if (draft?.role === "assistant" && !Transcript.carries(draft)) this.#messages = this.#messages.slice(0, -1);
  }
}
