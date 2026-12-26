import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { PositionOptions } from "./index.ts";

export const DEFAULT_TIMEOUT = 30_000;

export function positionOptions(options: PositionOptions | undefined): Required<PositionOptions> {
  const o = options ?? {};
  const ms = (name: "timeout" | "maximumAge", fallback: number) => {
    const value = o[name];
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "number" || Number.isNaN(value) || value < 0)
      throw new AkanNativeError("INVALID_ARGS", `${name} must be a number of ms >= 0`);
    return value;
  };
  return {
    enableHighAccuracy: o.enableHighAccuracy === true,
    timeout: ms("timeout", DEFAULT_TIMEOUT),
    maximumAge: ms("maximumAge", 0),
  };
}
