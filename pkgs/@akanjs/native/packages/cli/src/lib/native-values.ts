import { CliError } from "./log.ts";

const PLACEHOLDER = /\$\{([^{}]*)\}/g;
const VALUE_NAME = /^[A-Za-z_]\w*$/;

/** `native.values` put into every text of `value`; `from` is named when the app has none for a placeholder. */
export function fillValues<Value>(
  value: Value,
  values: Record<string, string>,
  from: string,
  escape: (text: string) => string = (text) => text,
): Value {
  const fill = (part: unknown): unknown => {
    if (typeof part === "string")
      return part.replace(PLACEHOLDER, (whole, name: string) => {
        if (name === "applicationId") return whole;
        const own = Object.hasOwn(values, name) ? values[name] : undefined;
        if (own === undefined) throw new CliError(`${from} asks for ${whole}: set native.values.${name}`);
        return escape(own);
      });
    if (Array.isArray(part)) return part.map(fill);
    if (part && typeof part === "object" && !(part instanceof Date))
      return Object.fromEntries(Object.entries(part).map(([key, entry]) => [key, fill(entry)]));
    return part;
  };
  return fill(value) as Value;
}

export function nativeValueProblems(values: unknown): string[] {
  if (values === undefined) return [];
  if (!values || typeof values !== "object" || Array.isArray(values))
    return ["native.values must be an object of texts"];
  return Object.entries(values).flatMap(([name, value]) => {
    if (name === "applicationId")
      return "native.values.applicationId is filled with the app's own id; use another name";
    if (!VALUE_NAME.test(name))
      return `native.values: ${JSON.stringify(name)} must be letters, digits and "_", and not start with a digit`;
    return typeof value === "string" && value ? [] : `native.values.${name} must be a text that is not empty`;
  });
}
