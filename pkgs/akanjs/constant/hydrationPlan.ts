import { FIELD_META } from "akanjs/base";

import { type Converter, converterOf } from "./crystalize";
import { dateSlotOf, isDateSlotField, toDateValue } from "./dateSlot";
import type { FieldObject } from "./fieldInfo";
import { FieldObjectCache } from "./fieldObjectCache";
import { defaultPlanOf } from "./getDefault";

interface PlanEntry {
  key: string;
  /** The own property the value lands on: the key itself, or a Date field's slot symbol. */
  target: string | symbol;
  convert: Converter;
  makeDefault: () => unknown;
}
type PlanTarget = Record<string | symbol, unknown>;
interface PlanOwner {
  [FIELD_META]: FieldObject;
}

/** @internal */
export class HydrationPlan {
  static readonly #byFieldObj = new FieldObjectCache((fieldObj) => new HydrationPlan(fieldObj));
  static of(cls: PlanOwner): HydrationPlan {
    return HydrationPlan.#byFieldObj.of(cls[FIELD_META]);
  }

  #entries: PlanEntry[];
  constructor(fieldObj: FieldObject) {
    const defaults = defaultPlanOf(fieldObj);
    this.#entries = Object.entries(fieldObj).map(([key, field]) => {
      const props = field.getProps();
      const isDateSlot = isDateSlotField(props);
      const convert: Converter = isDateSlot ? toDateValue : converterOf(props);
      const perCall = defaults.perCall.get(key);
      const rawDefault = perCall ?? (() => defaults.shared[key]);
      // A default goes through the converter too: an array literal is copied, a scalar record becomes an instance.
      return { key, target: isDateSlot ? dateSlotOf(key) : key, convert, makeDefault: () => convert(rawDefault()) };
    });
  }

  /** Fills every field: the value when the source carries one, the field's default otherwise. */
  construct(instance: object, source?: Record<string, unknown> | null) {
    const target = instance as PlanTarget;
    for (const entry of this.#entries) {
      const value = source === undefined || source === null ? undefined : source[entry.key];
      target[entry.target] = value === undefined ? entry.makeDefault() : entry.convert(value);
    }
  }

  /** Asks for one field's default anew. */
  refill(instance: object, key: string) {
    const entry = this.#entries.find((entry) => entry.key === key);
    if (entry) (instance as PlanTarget)[entry.target] = entry.makeDefault();
  }

  /** Overwrites only the fields the source names; `in` rather than own keys, so another instance's accessors count. */
  assign(instance: object, source: Record<string, unknown>) {
    const target = instance as PlanTarget;
    for (const entry of this.#entries) {
      if (!(entry.key in source)) continue;
      target[entry.target] = entry.convert(source[entry.key]);
    }
  }
}
