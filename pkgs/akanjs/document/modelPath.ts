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
