import type { ComponentType } from "react";

const KEY = Symbol.for("akanjs.webkit.lateCodeHold");
const held = globalThis as { [slot: symbol]: ComponentType | undefined };

/** The client reference a server page draws beside the fallback of a `lazy()` piece. */
export class LateCodeHoldReference {
  static set(reference: ComponentType) {
    held[KEY] = reference;
  }
  static get current(): ComponentType | undefined {
    return held[KEY];
  }
}
