import { FIELD_META, Float, getNonArrayModel, ID, Int, PrimitiveRegistry } from "akanjs/base";
import type { ConstantField, ConstantModelRef, FieldObject } from "akanjs/constant";

/**
 * A path with a dot between its names, or its steps where one of them is a key of a `Map` or a place in a list. The
 * place is a number.
 */
export type ModelPathRef = string | readonly (string | number)[];

export interface ModelPathRead {
  at: ModelPathRef;
  /** Why a query or an update cannot hold the path. */
  problem?: string;
}

/** What a field holds, or one step further in: a list of `arrDepth` levels, a `Map` of `of`, or one value. */
interface HeldValue {
  modelRef: ConstantModelRef;
  arrDepth: number;
  of?: unknown;
}

/**
 * Where a dotted path leads in a model. A key of a `Map` may hold dots, and `0` is a key of a `Map` and a place in a
 * list: only the declared fields tell them apart.
 */
export class ModelPath {
  static readonly #singleValues = new Set<unknown>([String, ID, Int, Float, Boolean, Date]);
  //? No list is as long, and past it SQLite counts from 0 again.
  static readonly #lastPlace = 2 ** 31 - 1;

  static stepsOf(path: ModelPathRef): readonly (string | number)[] {
    return typeof path === "string" ? path.split(".") : path;
  }

  static namesOf(path: ModelPathRef): readonly string[] {
    return typeof path === "string" ? path.split(".") : path.map(String);
  }

  static isPlace(name: string) {
    return /^\d+$/.test(name);
  }

  static read(fields: FieldObject, path: string): ModelPathRead {
    if (!path.includes(".")) return { at: path };
    const names = path.split(".");
    const steps: (string | number)[] = [...names];
    let held: FieldObject | null = fields;
    let at: ModelPathRef = path;
    for (let idx = 0; held && idx < names.length - 1; idx += 1) {
      const field: ConstantField | undefined = Object.hasOwn(held, names[idx]) ? held[names[idx]] : undefined;
      if (!field) break;
      let lists = field.arrDepth;
      for (; lists && ModelPath.isPlace(names[idx + 1] ?? ""); lists -= 1) {
        idx += 1;
        steps[idx] = Math.min(Number(names[idx]), ModelPath.#lastPlace);
        at = steps;
      }
      if (lists) break;
      if (!field.isMap) {
        held = ModelPath.#fieldsIn(field.modelRef);
        continue;
      }
      const [of, depth]: [ConstantModelRef, number] = getNonArrayModel(field.of as ConstantModelRef);
      held = depth ? null : ModelPath.#fieldsIn(of);
      if (!held) {
        if (depth || ModelPath.#isSingle(of)) at = [...steps.slice(0, idx + 1), names.slice(idx + 1).join(".")];
        break;
      }
      at = steps;
      idx += 1;
      const inner = names[idx + 1];
      if (inner !== undefined && !Object.hasOwn(held, inner))
        return { at, problem: ModelPath.#undeclared(path, names.slice(0, idx).join("."), inner) };
    }
    return { at };
  }

  /** The class of the one value at `path`: none for a list, a whole `Map` and what no field declares. */
  static typeOf(fields: FieldObject, path: string): ConstantModelRef | null {
    const held = ModelPath.#heldAt(fields, path);
    return held && !held.arrDepth && !held.of ? held.modelRef : null;
  }

  /** Whether the model declares a list at `path`: a field's, one inside an object or one under a key of a `Map`. */
  static isList(fields: FieldObject, path: string) {
    return !!ModelPath.#heldAt(fields, path)?.arrDepth;
  }

  /** What a row may hold for the list `value`: one of a single value is also that value alone. One value is no list. */
  static spelledList(value: unknown): unknown[] {
    if (!Array.isArray(value)) return (value ?? null) === null ? [value] : [];
    const isSingle = value.length === 1 && value[0] !== null && !Array.isArray(value[0]);
    return isSingle && !ModelPath.#isJsonOfMore(value[0]) ? [value, value[0]] : [value];
  }

  //? A whole list is compared by its JSON on SQLite, where the text `[]` and an empty list are the same.
  static #isJsonOfMore(value: unknown) {
    if (typeof value !== "string" || !/^[[{]/.test(value)) return false;
    try {
      return typeof JSON.parse(value) === "object";
    } catch {
      return false;
    }
  }

  static #heldAt(fields: FieldObject, path: string) {
    const [root = "", ...steps] = ModelPath.stepsOf(ModelPath.read(fields, path).at);
    let held: HeldValue | undefined = Object.hasOwn(fields, root) ? fields[root] : undefined;
    for (const step of steps) held = held && ModelPath.#within(held, step);
    return held;
  }

  static #within({ modelRef, arrDepth, of }: HeldValue, step: string | number): HeldValue | undefined {
    if (arrDepth) return typeof step === "number" ? { modelRef, arrDepth: arrDepth - 1, of } : undefined;
    if (of) {
      const [ref, depth]: [ConstantModelRef, number] = getNonArrayModel(of as ConstantModelRef);
      return { modelRef: ref, arrDepth: depth };
    }
    const fields = ModelPath.#fieldsIn(modelRef);
    return fields && Object.hasOwn(fields, step) ? fields[step] : undefined;
  }

  static #fieldsIn(modelRef: ConstantModelRef): FieldObject | null {
    const isObject = !PrimitiveRegistry.has(modelRef) && /^(scalar|input)$/.test(modelRef.modelType);
    return isObject ? modelRef[FIELD_META] : null;
  }

  /** Whether nothing can lie below the value: not so for `Any` and an app's own primitives, whose shape is not known. */
  static #isSingle(modelRef: ConstantModelRef) {
    return ModelPath.#singleValues.has(modelRef) || !PrimitiveRegistry.has(modelRef);
  }

  static #undeclared(path: string, map: string, name: string) {
    return (
      `"${path}" asks an object in the Map "${map}" for "${name}", which is no field of it. ` +
      `Where the dot belongs to the key, change the entry on the document, ${map}.set(key, value), and save() it`
    );
  }
}
