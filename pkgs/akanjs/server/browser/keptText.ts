type TextField = HTMLInputElement | HTMLTextAreaElement;

//? React writes what it drew over a text it was not told of; that ends a composition, and the input method types the same
//? part once more.
export class KeptText {
  static readonly #releases = new WeakMap<TextField, () => void>();

  static hold(field: TextField): void {
    if (KeptText.#releases.has(field)) return;
    const own = Object.getOwnPropertyDescriptor(field, "value");
    const drawn = Object.getPrototypeOf(field);
    //? React takes its setter from the prototype of a field's constructor, so a class reaches one field. Where it drew the
    //? field and left the part again, for a chunk still on its way, it has taken it already.
    if (own) {
      const set = (value: string) => KeptText.#isKept(field, value) || own.set?.call(field, value);
      Object.defineProperty(field, "value", { ...own, set });
    } else Object.setPrototypeOf(field, KeptText.#classOf(field.constructor as typeof HTMLInputElement).prototype);
    KeptText.#releases.set(field, () => {
      if (own) Object.defineProperty(field, "value", own);
      else Object.setPrototypeOf(field, drawn);
    });
  }

  static release(field: TextField): void {
    KeptText.#releases.get(field)?.();
    KeptText.#releases.delete(field);
  }

  static #isKept(field: TextField, value: string): boolean {
    return KeptText.#releases.has(field) && value === field.defaultValue;
  }

  static #classOf(Drawn: typeof HTMLInputElement) {
    return class extends Drawn {
      override get value() {
        return super.value;
      }
      override set value(value: string) {
        if (!KeptText.#isKept(this, value)) super.value = value;
      }
    };
  }
}
