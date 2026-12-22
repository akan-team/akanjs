import { FIELD_META } from "akanjs/base";
import { ConstantRegistry } from "./constantRegistry";
import type { FieldObject } from "./fieldInfo";
import type { ConstantModelRef } from "./via";

export interface ConstantReference {
  /** refName of the model that holds the field. */
  readonly model: string;
  /** Field key, dot-joined through embedded scalars: `address.owner`. */
  readonly field: string;
  /** Array levels summed along the path. */
  readonly arrDepth: number;
  /** True when any field along the path is nullable. */
  readonly nullable: boolean;
}

/** Target refName → the stored fields that point at it. */
export class ConstantReferenceIndex {
  readonly #references = new Map<string, ConstantReference[]>();

  constructor(models: Iterable<readonly [string, ConstantModelRef]>) {
    for (const [refName, modelRef] of models) {
      const root = { model: refName, field: "", arrDepth: 0, nullable: false };
      this.#collect(modelRef[FIELD_META], root, new Set());
    }
  }

  of(refName: string): readonly ConstantReference[] {
    return this.#references.get(refName) ?? [];
  }

  #collect(fieldMap: FieldObject, parent: ConstantReference, embedding: Set<ConstantModelRef>) {
    for (const [key, field] of Object.entries(fieldMap)) {
      if (!field.isClass || field.fieldType === "resolve") continue;
      const reference: ConstantReference = {
        model: parent.model,
        field: parent.field ? `${parent.field}.${key}` : key,
        arrDepth: parent.arrDepth + field.arrDepth,
        nullable: parent.nullable || field.nullable,
      };
      if (!field.isScalar) this.#add(field.modelRef, reference);
      // A scalar met again on its own path would expand forever; its references are already listed one level up.
      else if (!embedding.has(field.modelRef)) {
        embedding.add(field.modelRef);
        this.#collect(field.modelRef[FIELD_META], reference, embedding);
        embedding.delete(field.modelRef);
      }
    }
  }

  #add(target: ConstantModelRef, reference: ConstantReference) {
    const refName = ConstantRegistry.getRefName(target, { allowEmpty: true });
    if (!refName) return;
    const references = this.#references.get(refName);
    if (references) references.push(reference);
    else this.#references.set(refName, [reference]);
  }
}
