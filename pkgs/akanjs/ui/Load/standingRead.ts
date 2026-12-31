import { router } from "akanjs/client";
import { isUnreachable, LineReturn } from "akanjs/common";

/** What a read last answered, handed out in place of one the line failed, which is read again once the line is back. */
export class StandingRead<Value> {
  //? One wait for every read of the page: each of them asks for the same drawing.
  static readonly #line = /* @__PURE__ */ new LineReturn(() => router.refresh({ scope: "page" }));
  readonly #reads = new WeakMap<object, PromiseLike<Value>>();
  readonly #addresses = new WeakMap<object, string | undefined>();
  #answered: { value: Value; address: string | undefined } | null = null;

  /** The address of the page as the read was first handed over, `address` for one that is handed over now. */
  addressOf(read: PromiseLike<Value>, address: string | undefined): string | undefined {
    if (!this.#addresses.has(read)) this.#addresses.set(read, address);
    return this.#addresses.get(read);
  }

  //? Kept per promise: React reads one promise again on each try, and a new one would suspend it for good.
  of(read: PromiseLike<Value>): PromiseLike<Value> {
    const known = this.#reads.get(read);
    if (known) return known;
    const address = this.#addresses.get(read);
    const standing = Promise.resolve(read).then(
      (value) => {
        this.#answered = { value, address };
        StandingRead.#line.settle();
        return value;
      },
      (error: unknown) => {
        if (!this.#answered || this.#answered.address !== address || !isUnreachable(error)) throw error;
        if (!StandingRead.#line.owed) StandingRead.#line.owe();
        return this.#answered.value;
      },
    );
    this.#reads.set(read, standing);
    return standing;
  }
}
