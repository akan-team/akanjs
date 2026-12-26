import { type Cls, type EnumInstance, getNonArrayModel, PrimitiveRegistry, type PrimitiveScalar } from "akanjs/base";
import { type ConstantFieldTypeInput, ConstantRegistry, FieldPlan, type FieldPlanEntry } from "akanjs/constant";
import type { ReturnInfo } from "./endpointInfo";

type Returns = ReturnInfo<ConstantFieldTypeInput, boolean>;
interface Declared {
  arrDepth: number;
  enum?: EnumInstance;
  of?: unknown;
}

/**
 * Tells a cached answer of the declared shape from one that another version of the app kept, by a mark of the shape in
 * front of it. The mark is beside the answer, not in its key, so dropping an answer reaches the servers of every version.
 */
export class AnswerShape {
  static readonly #prefix = "shape:";
  static readonly #marks = new WeakMap<Returns, { head: string; generation: number }>();

  static seal(answer: string, returns: Returns): string {
    return `${AnswerShape.#headOf(returns)}${answer}`;
  }

  /** The answer `seal` was given, or `null` when it was sealed for another shape. */
  static open(stored: string, returns: Returns): string | null {
    const head = AnswerShape.#headOf(returns);
    if (stored.startsWith(head)) return stored.slice(head.length);
    //? 4.0.2 and before kept the JSON alone. What is not JSON either was no answer of theirs, and throws.
    if (!stored.startsWith(AnswerShape.#prefix)) JSON.parse(stored);
    return null;
  }

  static #headOf(returns: Returns): string {
    const made = AnswerShape.#marks.get(returns);
    if (made?.generation === FieldPlan.generation) return made.head;
    const shape = [returns.nullable, AnswerShape.#shapeOf(returns.returnRef as Cls, returns, [])];
    const mark = new Bun.CryptoHasher("sha256").update(JSON.stringify(shape)).digest("hex").slice(0, 16);
    const head = `${AnswerShape.#prefix}${mark}:`;
    AnswerShape.#marks.set(returns, { head, generation: FieldPlan.generation });
    return head;
  }

  static #shapeOf(ref: Cls, { arrDepth, enum: enumRef, of }: Declared, within: Cls[]): unknown {
    if (enumRef) return [arrDepth, AnswerShape.#nameOf(ref), enumRef.values.toSorted()];
    if ((ref as unknown) === Map) {
      const [itemRef, itemDepth] = getNonArrayModel(of as Cls);
      return [arrDepth, "Map", AnswerShape.#shapeOf(itemRef, { arrDepth: itemDepth }, within)];
    }
    const isLeaf = PrimitiveRegistry.has(ref) || within.includes(ref);
    const plan = isLeaf ? null : FieldPlan.find(ref);
    if (!plan) return [arrDepth, AnswerShape.#nameOf(ref)];
    const fields = plan.entries
      .filter(({ kind }) => kind !== "computed")
      .map((entry) => AnswerShape.#fieldOf(entry, [...within, ref]))
      .toSorted(([a], [b]) => (a < b ? -1 : 1));
    return [arrDepth, fields];
  }

  //? The cache keeps what the handler returned: a relation in it is an id, and a `resolve` field is not in it yet.
  static #fieldOf({ key, field, kind }: FieldPlanEntry, within: Cls[]): [string, ...unknown[]] {
    const shape =
      kind === "relation"
        ? [field.arrDepth, AnswerShape.#nameOf(field.modelRef)]
        : AnswerShape.#shapeOf(field.modelRef, field, within);
    return [key, field.fieldType, field.nullable, shape];
  }

  static #nameOf(ref: Cls): string {
    if (PrimitiveRegistry.has(ref)) return PrimitiveRegistry.getName(ref as typeof PrimitiveScalar);
    return ConstantRegistry.getRefName(ref, { allowEmpty: true }) ?? ref.name;
  }
}
