import { FIELD_META, Float, getNonArrayModel, ID, Int, PrimitiveRegistry } from "akanjs/base";
import type { ConstantField, ConstantModelRef, FieldObject } from "akanjs/constant";

/** A path with a dot between its names, or the names themselves where one of them is a key of a `Map`. */
export type ModelPathRef = string | readonly string[];

export interface ModelPathRead {
  at: ModelPathRef;
  /** Why a query or an update cannot hold the path. */
  problem?: string;
}

/** Where a dotted path leads in a model: a key of a `Map` may hold dots, which only the declared fields tell apart. */
export class ModelPath {
  static readonly #singleValues = new Set<unknown>([String, ID, Int, Float, Boolean, Date]);

  static namesOf(path: ModelPathRef): readonly string[] {
    return typeof path === "string" ? path.split(".") : path;
  }

  static read(fields: FieldObject, path: string): ModelPathRead {
    if (!path.includes(".")) return { at: path };
    const names = path.split(".");
    let held: FieldObject | null = fields;
    let at: ModelPathRef = path;
    for (let idx = 0; held && idx < names.length - 1; idx += 1) {
      const field: ConstantField | undefined = Object.hasOwn(held, names[idx]) ? held[names[idx]] : undefined;
      if (!field || field.isArray) break;
      if (!field.isMap) {
        held = ModelPath.#fieldsIn(field.modelRef);
        continue;
      }
      const [of, depth]: [ConstantModelRef, number] = getNonArrayModel(field.of as ConstantModelRef);
      held = depth ? null : ModelPath.#fieldsIn(of);
      if (!held) {
        if (depth || ModelPath.#isSingle(of)) at = [...names.slice(0, idx + 1), names.slice(idx + 1).join(".")];
        break;
      }
      at = names;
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
