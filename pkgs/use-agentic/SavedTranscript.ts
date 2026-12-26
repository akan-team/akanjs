import type { SessionHistory } from "./AgentSession";
import { LateWrite, type LeaveListener } from "./LateWrite";
import { SessionQuestion } from "./SessionQuestion";
import type { SessionTranscript } from "./SessionTranscript";
import type { ChatMessage } from "./types";
import { Transcript } from "./wire/Transcript";

export class SavedTranscript {
  readonly #transcript: SessionTranscript;
  readonly #landed: (messages: ChatMessage[]) => void;
  readonly #lateSave: LateWrite;
  // Mutable rather than read off the session's options: it can be attached after construction, which is what lets a
  // zone be assembled by a server component and still keep its transcript where the app keeps it.
  #history: SessionHistory | undefined;
  #saving: Promise<unknown> = Promise.resolve();
  #restoring = false;

  constructor(transcript: SessionTranscript, landed: (messages: ChatMessage[]) => void, onLeave?: LeaveListener) {
    this.#transcript = transcript;
    this.#landed = landed;
    this.#lateSave = new LateWrite(onLeave);
  }

  get isRestoring() {
    return this.#restoring;
  }

  attach(history: SessionHistory | null | undefined) {
    this.#history = history ?? undefined;
    // Detaches only what this call installed. Whoever attached last owns the slot — another mount, or a host
    // taking it back — and an unmount that arrives after them must not silently stop their saving.
    return () => {
      if (history && this.#history === history) this.#history = undefined;
    };
  }

  load(): ChatMessage[] | null {
    const loaded = SavedTranscript.#loaded(this.#history);
    if (Array.isArray(loaded)) return loaded;
    this.#restoring = true;
    void this.#hydrate(loaded);
    return null;
  }

  /** Debounced: streaming patches the last message on every delta, and a save per delta would thrash storage. */
  save(waitMs?: number) {
    const history = this.#history;
    if (!history) return;
    this.#lateSave.schedule(() => {
      // Chained, not fired: an async host save issued per change would race, and the loser writing last would
      // persist the older transcript. Reading the messages at run time also collapses a queued pair into one save.
      this.#saving = this.#saving.then(() => history.save(this.#transcript.messages)).catch(() => undefined);
    }, waitMs);
  }

  forget({ keepHistory }: { keepHistory: boolean }): Promise<unknown> | null {
    // The pending debounced save would re-create the entry clear() just removed.
    this.#lateSave.cancel();
    const history = keepHistory ? undefined : this.#history;
    if (!history) return null;
    // Chained behind the pending saves so a clear can never be overtaken by one queued before it.
    this.#saving = this.#saving.then(() => history.clear()).catch(() => undefined);
    return this.#saving;
  }

  async #hydrate(pending: Promise<ChatMessage[]>) {
    let loaded: ChatMessage[] = [];
    try {
      loaded = await pending;
    } catch {
      // History is best-effort; a transcript that cannot be fetched leaves the chat starting empty.
    }
    this.#restoring = false;
    this.#landed(loaded);
  }

  /** Sync for the storage case, a promise for a host that fetches — `load` takes whichever it gets. */
  static #loaded(history: SessionHistory | undefined): ChatMessage[] | Promise<ChatMessage[]> {
    if (!history) return [];
    try {
      const messages = history.load();
      if (messages instanceof Promise) return messages.then(SavedTranscript.#settled, () => []);
      return SavedTranscript.#settled(messages);
    } catch {
      return [];
    }
  }

  static #settled(messages: ChatMessage[] | null): ChatMessage[] {
    // A reload mid-turn leaves both an assistant draft that never settled and calls nothing answered.
    return Array.isArray(messages) ? Transcript.sanitize(messages, SessionQuestion.openCall(messages)?.id) : [];
  }
}
