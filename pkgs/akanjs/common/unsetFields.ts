type Doc = Record<string, unknown>;
type StandIns = Record<string, unknown>;

/**
 * The required fields a stored row holds nothing for. Its document answers a stand-in there, such as `""` or `0`, until
 * something assigns the field: whatever is assigned is a value like any other then, the same as the stand-in too.
 */
export class UnsetFields {
  //? Registered by name, as one server may hold two copies of this module.
  static readonly #standIns = Symbol.for("akan.unsetFields");
  static readonly #descriptors = new Map<string, PropertyDescriptor>();
  static readonly #print = Symbol.for("nodejs.util.inspect.custom");

  /** Says of `data`, a row's values on their way into a document, which of them are stand-ins. */
  static note<Data extends object>(data: Data, standIns: StandIns | undefined): Data {
    return Object.defineProperty(data, UnsetFields.#standIns, { value: standIns, configurable: true });
  }

  /** Has `doc`, which holds a value in each of these fields already, answer `standIns` there until one is assigned. */
  static hold(doc: object, standIns: StandIns | undefined) {
    if (!standIns && !UnsetFields.standInsOf(doc)) return;
    UnsetFields.note(doc, standIns);
    Object.defineProperty(doc, UnsetFields.#print, { value: UnsetFields.#plain, configurable: true });
    for (const field in standIns) Object.defineProperty(doc, field, UnsetFields.#descriptorOf(field));
  }

  /** Undefined where the row held every field. */
  static standInsOf(doc: object): StandIns | undefined {
    return (doc as Record<symbol, StandIns | undefined>)[UnsetFields.#standIns];
  }

  /** The fields nothing was assigned to yet. */
  static of(doc: object): string[] {
    const standIns = UnsetFields.standInsOf(doc);
    return standIns ? Object.keys(standIns).filter((field) => UnsetFields.#isUnset(doc, field)) : [];
  }

  /** The fields that were assigned since the row was read. */
  static givenOn(doc: object): string[] {
    const standIns = UnsetFields.standInsOf(doc);
    return standIns ? Object.keys(standIns).filter((field) => !UnsetFields.#isUnset(doc, field)) : [];
  }

  //? Printed as it is, the document would show `[Getter/Setter]` in place of these values.
  static #plain(this: object): object {
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this);
  }

  static #isUnset(doc: object, field: string) {
    return !!Object.getOwnPropertyDescriptor(doc, field)?.get;
  }

  static #give(doc: object, field: string, value: unknown) {
    Object.defineProperty(doc, field, { value, configurable: true, enumerable: true, writable: true });
  }

  static #descriptorOf(field: string): PropertyDescriptor {
    const known = UnsetFields.#descriptors.get(field);
    if (known) return known;
    const descriptor: PropertyDescriptor = {
      configurable: true,
      enumerable: true,
      get(this: Doc) {
        return UnsetFields.standInsOf(this)?.[field];
      },
      set(this: Doc, value: unknown) {
        UnsetFields.#give(this, field, value);
      },
    };
    UnsetFields.#descriptors.set(field, descriptor);
    return descriptor;
  }
}
