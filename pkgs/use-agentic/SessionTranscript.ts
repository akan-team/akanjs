import type { ChatMessage, ToolCallRequest } from "./types";
import { Transcript } from "./wire/Transcript";

export class SessionTranscript {
  readonly #changed: () => void;
  readonly #grew: () => void;
  #messages: ChatMessage[] = [];

  constructor(changed: () => void, grew: () => void) {
    this.#changed = changed;
    this.#grew = grew;
  }

  get messages(): readonly ChatMessage[] {
    return this.#messages;
  }

  append(message: ChatMessage) {
    this.#messages = [...this.#messages, message];
    this.#changed();
  }

  patch(patch: Partial<ChatMessage>) {
    if (this.#amend(patch)) this.#changed();
  }

  /** The answer so far. Its first piece is told of at once, the rest as a frame allows. */
  write(text: string) {
    const isFirst = !this.#messages[this.#messages.length - 1]?.text;
    if (!this.#amend({ text })) return;
    if (isFirst) this.#changed();
    else this.#grew();
  }

  #amend(patch: Partial<ChatMessage>) {
    const last = this.#messages[this.#messages.length - 1];
    if (!last) return false;
    this.#messages = [...this.#messages.slice(0, -1), { ...last, ...patch }];
    return true;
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
