import { router } from "akanjs/client";
import { isUnreachable, LineReturn } from "akanjs/common";
import { hasPassedOn } from "../../client/pagePeople";
import { askingPeople } from "../../client/sessionIdentity";
import type { LayerDrawn } from "../../webkit/layerDrawingContext";
import { isListRead } from "./useTurn";

/**
 * What a read last answered, handed out in place of one the line failed, which is read again once the line is back. The
 * answer to somebody who is gone by then is withheld, and the page drawn again for whoever is there.
 */
export class StandingRead<Value> {
  //? One wait for every read of the page: each of them asks for the same drawing.
  static readonly #line = /* @__PURE__ */ new LineReturn(() => router.refresh({ scope: "page" }));
  readonly #reads = new WeakMap<object, PromiseLike<Value>>();
  readonly #addresses = new WeakMap<object, string | undefined>();
  readonly #withheld = new WeakMap<object, () => void>();
  #handed: { read: object; drawing: LayerDrawn } | null = null;
  #answered: { value: Value; address: string | undefined } | null = null;

  /** The address of the page as the read was first handed over, `address` for one that is handed over now. */
  addressOf(read: PromiseLike<Value>, address: string | undefined): string | undefined {
    if (!this.#addresses.has(read)) this.#addresses.set(read, address);
    return this.#addresses.get(read);
  }

  //? Kept per promise: React reads one promise again on each try, and a new one would suspend it for good.
  of(read: PromiseLike<Value>, drawing: LayerDrawn | null): PromiseLike<Value> {
    const known = this.#reads.get(read);
    if (known) return known;
    const address = this.#addresses.get(read);
    const people = askingPeople();
    const isFormers = () => hasPassedOn(people, askingPeople());
    const isWithheld = () => !!drawing && (drawing.isFormers || isFormers());
    const standing = Promise.resolve(read).then(
      (value) => {
        if (isWithheld() && !isListRead(read)) return this.#withhold(read, isFormers);
        this.#answered = { value, address };
        StandingRead.#line.settle();
        return value;
      },
      (error: unknown) => {
        if (isWithheld()) return this.#withhold(read, isFormers);
        if (!this.#answered || this.#answered.address !== address || !isUnreachable(error)) throw error;
        if (!StandingRead.#line.owed) StandingRead.#line.owe();
        return this.#answered.value;
      },
    );
    //? React may drop a drawing before anything in it waits; whoever does wait still gets the refusal.
    void standing.catch(() => undefined);
    this.#reads.set(read, standing);
    return standing;
  }

  /** Notes what the page on screen hands over, and in which drawing of it; `null` once it is off screen. */
  handed(read: object, drawing: LayerDrawn | null) {
    this.#handed = drawing && { read, drawing };
    this.#settle();
    return () => {
      this.#handed = null;
    };
  }

  #withhold(read: PromiseLike<Value>, isFormers: () => boolean): Promise<Value> {
    return new Promise((resolve, reject) => {
      this.#withheld.set(read, () => {
        if (isFormers()) reject("base.loadFailed");
        else resolve(read);
      });
      this.#settle();
    });
  }

  //? A page drawn for whoever is there hands over a new promise. The same one is held by a component of the page, which
  //? asks for no other: it may have asked for them, as the page had been drawn for somebody before.
  #settle() {
    if (!this.#handed) return;
    const { read, drawing } = this.#handed;
    const end = this.#withheld.get(read);
    if (!end) return;
    if (drawing.isFormers) return drawing.renew();
    this.#withheld.delete(read);
    end();
  }
}
