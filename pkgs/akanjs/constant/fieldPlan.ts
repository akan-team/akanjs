import { FIELD_META, PrimitiveRegistry, type PrimitiveScalar } from "akanjs/base";

import type { ConstantField, FieldObject } from "./fieldInfo";
import { FieldObjectCache } from "./fieldObjectCache";

/**
 * What a response does with a field: leaves it out (`hidden` / `secret`), computes it (`resolve`), copies it (a
 * primitive or a Map), walks into it (an embedded scalar), or loads what it points at (a relation).
 * @internal
 */
export type FieldPlanKind = "masked" | "computed" | "value" | "scalar" | "relation";

/** @internal */
export interface FieldPlanEntry {
  key: string;
  field: ConstantField;
  kind: FieldPlanKind;
  /** Points at another stored model, so an input carries its id; independent of `kind`, as `serialize` reads it. */
  isRelationRef: boolean;
  /** The scalar class of a primitive field, which `serialize` calls straight; `null` for everything else. */
  primitive: typeof PrimitiveScalar | null;
  serializeOption: { nullable: boolean; key: string };
  isClass: boolean;
  isMap: boolean;
  arrDepth: number;
  of: unknown;
  visual: boolean;
}
interface PlanOwner {
  [FIELD_META]: FieldObject;
}

/** @internal */
export class FieldPlan {
  static readonly #byFieldObj = new FieldObjectCache((fieldObj) => new FieldPlan(fieldObj));
  static #computingAsync = new Set<FieldPlan>();
  static of(cls: PlanOwner): FieldPlan {
    return FieldPlan.#byFieldObj.of(cls[FIELD_META]);
  }
  static find(model: unknown): FieldPlan | null {
    const fieldObj = (model as Partial<PlanOwner> | null | undefined)?.[FIELD_META];
    return fieldObj && typeof fieldObj === "object" ? FieldPlan.#byFieldObj.of(fieldObj) : null;
  }

  /** Changes when any model is extended, so what was built from a plan is known to be stale. */
  static get generation(): number {
    return FieldObjectCache.generation;
  }

  readonly entries: readonly FieldPlanEntry[];
  #byKey: Map<string, FieldPlanEntry> | null = null;
  #resolvesAsync: { value: boolean; generation: number } | null = null;
  constructor(fieldObj: FieldObject) {
    this.entries = Object.entries(fieldObj).map(([key, field]) => ({
      key,
      field,
      kind: FieldPlan.#kindOf(field),
      isRelationRef: field.isClass && !field.isScalar,
      primitive: PrimitiveRegistry.has(field.modelRef) ? (field.modelRef as unknown as typeof PrimitiveScalar) : null,
      serializeOption: { nullable: field.nullable, key },
      isClass: field.isClass,
      isMap: field.isMap,
      arrDepth: field.arrDepth,
      of: field.of,
      visual: field.visual,
    }));
  }

  entryOf(key: string): FieldPlanEntry | undefined {
    this.#byKey ??= new Map(this.entries.map((entry) => [entry.key, entry]));
    return this.#byKey.get(key);
  }

  static #kindOf(field: ConstantField): FieldPlanKind {
    if (field.fieldType === "hidden" || field.fieldType === "secret") return "masked";
    if (field.fieldType === "resolve") return "computed";
    if (!field.isClass) return "value";
    return field.isScalar ? "scalar" : "relation";
  }

  /** Whether resolving a value of this class awaits anything: a relation, a resolve field, or one in a scalar below. */
  get resolvesAsync(): boolean {
    if (this.#resolvesAsync?.generation === FieldObjectCache.generation) return this.#resolvesAsync.value;
    //? A scalar that reaches itself counts as async: the general path is right for every shape, the sync one is not.
    if (FieldPlan.#computingAsync.has(this)) return true;
    FieldPlan.#computingAsync.add(this);
    try {
      const value = this.entries.some(
        ({ kind, field }) =>
          kind === "computed" ||
          kind === "relation" ||
          (kind === "scalar" && FieldPlan.of(field.modelRef).resolvesAsync),
      );
      this.#resolvesAsync = { value, generation: FieldObjectCache.generation };
      return value;
    } finally {
      FieldPlan.#computingAsync.delete(this);
    }
  }
}
