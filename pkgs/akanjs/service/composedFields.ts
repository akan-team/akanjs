import type { Cls } from "akanjs/base";

interface Composition {
  live: object;
  composed: Set<Cls>;
}

//* Mixing a library's service into an app's copies its prototype alone. Its fields come from here: a base constructor
//* that returns the live instance has the library's own class write them on it, `#private` ones included.
export class ComposedFields {
  static #next: (Composition & { libSrv: Cls }) | null = null;

  static compose(self: object, target: Cls, base: Cls, libSrvs: Cls[]): object {
    const next = ComposedFields.#next?.libSrv === target ? ComposedFields.#next : null;
    if (next) ComposedFields.#next = null;
    if (!next && !libSrvs.length) return self;
    const { live, composed }: Composition = next ?? { live: self, composed: new Set() };
    for (const libSrv of libSrvs) {
      if (composed.has(libSrv)) continue;
      composed.add(libSrv);
      ComposedFields.#next = { live, composed, libSrv };
      try {
        new libSrv();
      } finally {
        ComposedFields.#next = null;
      }
    }
    ComposedFields.#uncoverMethods(live, target, base);
    return live;
  }

  //? A method sits on the prototype, where a field hides it: one that overrides a library's field, and one that a
  //? library only declares (`send!: () => void`) and another implements.
  static #uncoverMethods(live: object, target: Cls, base: Cls) {
    const overrides = new Set<string>();
    for (let level = target.prototype; level && level !== base.prototype; level = Object.getPrototypeOf(level))
      for (const name of Object.getOwnPropertyNames(level)) overrides.add(name);
    for (const name of Object.getOwnPropertyNames(live)) {
      const isDeclaredOnly = Reflect.get(live, name) === undefined && name in Object.getPrototypeOf(live);
      if (overrides.has(name) || isDeclaredOnly) Reflect.deleteProperty(live, name);
    }
  }
}
