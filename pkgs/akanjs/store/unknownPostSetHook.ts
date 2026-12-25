import { FIELD_META } from "akanjs/base";
import { formSetterNames } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import { isPostSetHook } from "./postSetHook";
import type { StoreCls } from "./store";

// A `_postSet<Field>` hook cannot be typed (TS2425), so a misspelled one would silently never run.
export class UnknownPostSetHook {
  static warn(store: StoreCls) {
    const hooks = Object.getOwnPropertyNames(store.prototype).filter(isPostSetHook);
    if (!hooks.length) return;
    const model = ConstantRegistry.getDatabase(store.refName, { allowEmpty: true });
    if (!model) return;
    const known = new Set(
      Object.keys(model.full[FIELD_META] as object).map((key) => formSetterNames("", key).postSetField),
    );
    for (const hook of hooks.filter((key) => !known.has(key)))
      console.warn(`[${store.refName}Store] ${hook} matches no field of ${store.refName}, so it will never run.`);
  }
}
