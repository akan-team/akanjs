type Method = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Counts the elements a run's loops, lookups and copies pass over, however long they take. It sees
 * `for…of`, spreads, and the methods of arrays, maps, sets and `Object`; not an index loop, and no object spread.
 */
export class WorkMeter {
  static #steps = 0;
  static readonly #walks = new Set(
    "map filter forEach some every find findIndex findLast flatMap reduce includes indexOf concat slice sort join".split(
      " ",
    ),
  );

  static install() {
    for (const source of [[], new Map(), new Set()]) {
      const steps = Object.getPrototypeOf(source[Symbol.iterator]()) as Record<string, Method>;
      WorkMeter.#count(steps, "next", () => 1);
      const methods = Object.getPrototypeOf(source) as Record<string, Method>;
      for (const name of Object.getOwnPropertyNames(methods))
        if (WorkMeter.#walks.has(name)) WorkMeter.#count(methods, name, WorkMeter.#sizeOf);
    }
    for (const name of ["keys", "values", "entries", "assign", "getOwnPropertyNames"])
      WorkMeter.#count(Object as unknown as Record<string, Method>, name, (_, args, made) =>
        Array.isArray(made)
          ? made.length
          : args.slice(1).reduce<number>((sum, part) => sum + WorkMeter.#keysOf(part), 0),
      );
  }

  static get steps() {
    return WorkMeter.#steps;
  }

  static #keysOf(part: unknown) {
    let keys = 0;
    for (const _ in part as object) keys += 1;
    return keys;
  }

  static #sizeOf(target: unknown) {
    const { length, size } = target as { length?: number; size?: number };
    return length ?? size ?? 0;
  }

  static #count(
    owner: Record<string, Method>,
    name: string,
    stepsOf: (target: unknown, args: unknown[], made: unknown) => number,
  ) {
    const original = owner[name] as Method;
    Object.defineProperty(owner, name, {
      configurable: true,
      writable: true,
      value(this: unknown, ...args: unknown[]) {
        const made = original.apply(this, args);
        WorkMeter.#steps += stepsOf(this, args, made);
        return made;
      },
    });
  }
}
