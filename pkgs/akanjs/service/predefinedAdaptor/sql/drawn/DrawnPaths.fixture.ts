import { baseFields, type DrawnField, type DrawnFields } from "./drawnCase.fixture";

/** One of what a list or a Map holds; a key of a Map holds a null as well. */
const single = ({ many, ...field }: DrawnField): DrawnField => (many === "map" ? { ...field, optional: true } : field);

/** Where a dotted path leads in a drawn model: into an embedded value, to a Map's key or to a place in a list. */
export class DrawnPaths {
  /** The keys from the document's top down to the value; the name after a Map is one key, dots and all. */
  static keysOf(path: string, fields: DrawnFields): string[] {
    return DrawnPaths.#walk(path, fields).keys;
  }

  static fieldOf(path: string, fields: DrawnFields): DrawnField | undefined {
    return DrawnPaths.#walk(path, fields).field;
  }

  static #walk(path: string, fields: DrawnFields): { keys: string[]; field: DrawnField | undefined } {
    const [head = "", ...rest] = path.split(".");
    const field = fields[head] ?? baseFields[head];
    if (!rest.length || !field) return { keys: [head], field };
    const [key = "", ...below] = rest;
    if (field.many === "map" && field.kind !== "Object") return { keys: [head, rest.join(".")], field: single(field) };
    if (!field.many) return DrawnPaths.#under([head], rest.join("."), field);
    if (!below.length) return { keys: [head, key], field: single(field) };
    return DrawnPaths.#under([head, key], below.join("."), field);
  }

  static #under(above: string[], path: string, { fields = {} }: DrawnField) {
    const { keys, field } = DrawnPaths.#walk(path, fields);
    return { keys: [...above, ...keys], field };
  }
}
