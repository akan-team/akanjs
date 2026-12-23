import type { InternalArgInfo } from "./endpointInfo";
import { Exception } from "./exception";
import type { SignalContext } from "./signalContext";

/** What each `.with()` argument of one call resolves to, in the order they are declared. */
export class InternalArgValues {
  static async resolve(context: SignalContext, infos: InternalArgInfo<boolean>[]): Promise<unknown[]> {
    const resolving: unknown[] = [];
    try {
      for (const info of infos) resolving.push(InternalArgValues.#start(context, info));
    } catch (error) {
      //? The arguments already started are nobody's to await now: one failing later would be an unhandled rejection.
      void Promise.allSettled(resolving);
      throw error;
    }
    return await Promise.all(resolving);
  }

  static #start(context: SignalContext, info: InternalArgInfo<boolean>): unknown {
    const value: unknown = new info.argRef().getArg(context);
    if (!(value instanceof Promise)) return InternalArgValues.#admit(info, value);
    return value.then((settled: unknown) => InternalArgValues.#admit(info, settled));
  }

  static #admit(info: InternalArgInfo<boolean>, value: unknown): unknown {
    if ((value ?? null) !== null) return value;
    if (info.option?.nullable) return null;
    throw new Exception.Unauthorized(`Internal Argument ${info.argRef.name} is required`);
  }
}
