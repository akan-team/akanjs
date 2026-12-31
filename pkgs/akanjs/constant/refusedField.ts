import { ScalarError } from "akanjs/base";

const refusals = new WeakMap<object, { text: string; path: string }>();

/** @internal The refusal of a value with the field that held it, the outermost first. Another error comes back as it is. */
export const refusedIn = (error: unknown, field: string): unknown => {
  if (!ScalarError.is(error, "invalidValue", "missingValue")) return error;
  const inner = refusals.get(error);
  const [text, path] = inner ? [inner.text, `${field}.${inner.path}`] : [error.message, field];
  const refusal = new ScalarError(error.code, `${text} in "${path}"`);
  refusals.set(refusal, { text, path });
  return refusal;
};
