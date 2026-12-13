import type { FieldObject } from "./fieldInfo";

export class FieldObjectCache<Value> {
  static readonly #caches: FieldObjectCache<unknown>[] = [];
  static #generation = 0;
  static get generation() {
    return FieldObjectCache.#generation;
  }
  static extend(fieldObj: FieldObject, fields: FieldObject): FieldObject {
    Object.assign(fieldObj, fields);
    for (const cache of FieldObjectCache.#caches) cache.#byFieldObj.delete(fieldObj);
    FieldObjectCache.#generation += 1;
    return fieldObj;
  }

  readonly #byFieldObj = new WeakMap<FieldObject, Value>();
  readonly #build: (fieldObj: FieldObject) => Value;
  constructor(build: (fieldObj: FieldObject) => Value) {
    this.#build = build;
    FieldObjectCache.#caches.push(this as FieldObjectCache<unknown>);
  }
  of(fieldObj: FieldObject): Value {
    const cached = this.#byFieldObj.get(fieldObj);
    if (cached !== undefined) return cached;
    const value = this.#build(fieldObj);
    this.#byFieldObj.set(fieldObj, value);
    return value;
  }
}
