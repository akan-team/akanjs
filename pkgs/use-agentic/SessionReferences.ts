import type { MessageReference } from "./types";
import { Reference } from "./wire/Reference";

export class SessionReferences {
  readonly #changed: () => void;
  #staged: MessageReference[] = [];
  #inserts: MessageReference[] = [];
  #chats = 0;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get staged(): readonly MessageReference[] {
    return this.#staged;
  }

  get inserts(): readonly MessageReference[] {
    return this.#inserts;
  }

  stage = (reference: MessageReference) => {
    this.#stage(Reference.clipped(reference));
    this.#changed();
  };

  refer = (reference: MessageReference) => {
    const clipped = Reference.clipped(reference);
    this.#stage(clipped);
    if (this.#chats) this.#inserts = [...this.#inserts.filter((one) => !Reference.same(one, clipped)), clipped];
    else
      console.warn(
        `No chat is rendering this agent session, so "${clipped.label}" was staged with no token written for it. ` +
          "The component calling this and an <Agent.Chat /> have to share one session — check which <Agent.Zone> " +
          "each of them is inside.",
      );
    this.#changed();
  };

  insertApplied = (key: string) => {
    const next = this.#inserts.filter((one) => Reference.keyOf(one) !== key);
    if (next.length === this.#inserts.length) return;
    this.#inserts = next;
    this.#changed();
  };

  restore = (references: readonly MessageReference[]) => {
    const fresh = references.filter((one) => !this.#staged.some((held) => Reference.same(held, one)));
    if (!fresh.length) return;
    this.#staged = [...fresh.map((one) => Reference.clipped(one)), ...this.#staged];
    this.#changed();
  };

  attachChat = () => {
    this.#chats += 1;
    return () => {
      this.#chats = Math.max(0, this.#chats - 1);
    };
  };

  unstage = (key: string) => {
    const next = this.#staged.filter((one) => Reference.keyOf(one) !== key);
    if (next.length === this.#staged.length) return;
    this.#staged = next;
    this.#changed();
  };

  clear = () => {
    if (!this.#staged.length && !this.#inserts.length) return;
    this.forget();
    this.#changed();
  };

  forget() {
    this.#staged = [];
    this.#inserts = [];
  }

  #stage(clipped: MessageReference) {
    const at = this.#staged.findIndex((one) => Reference.same(one, clipped));
    this.#staged =
      at === -1 ? [...this.#staged, clipped] : this.#staged.map((one, idx) => (idx === at ? clipped : one));
  }
}
