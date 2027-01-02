type TextField = HTMLInputElement | HTMLTextAreaElement;

export class KeptText {
  static readonly #fields = new WeakSet<TextField>();

  static hold(field: TextField): void {
    if (KeptText.#fields.has(field)) return;
    KeptText.#fields.add(field);
    Object.setPrototypeOf(field, KeptText.#classOf(field.constructor as typeof HTMLInputElement).prototype);
  }

  static release(field: TextField): void {
    if (KeptText.#fields.delete(field))
      Object.setPrototypeOf(field, Object.getPrototypeOf(Object.getPrototypeOf(field)));
  }

  //? React writes what it drew over a text it was not told of; that ends a composition, and the input method types the
  //? same part once more. It takes its setter from the prototype of a field's constructor, so a class reaches one field.
  static #classOf(Drawn: typeof HTMLInputElement) {
    return class extends Drawn {
      override get value() {
        return super.value;
      }
      override set value(value: string) {
        if (!KeptText.#fields.has(this) || value !== this.defaultValue) super.value = value;
      }
    };
  }
}
