import { capitalize, interpolateTranslation } from "akanjs/common";

export const humanize = (name: string) => capitalize(name.replace(/([a-z\d])([A-Z])/g, "$1 $2").trim());

/** A dictionary miss returns the key itself (`makeTrans`), so a raw `user.insight.count` would ship as the label. */
export const dictLabel = (translate: (key: string) => string, key: string, name: string) => {
  const label = translate(key);
  return label === key ? humanize(name) : label;
};

/** An enum's value as its dictionary names it, and as stored where the app wrote no text for it. */
export const enumLabel = (translate: (key: string) => string, enumName: string | undefined, value: string) => {
  const key = `${enumName}.${value}`;
  const label = enumName ? translate(key) : key;
  return label === key ? value : label;
};

/** A column with no renderer still has to print something a React child accepts, objects and arrays included. */
export const formatCell = (value: unknown) => {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};

export const formatStat = (value: unknown, lang: string) => {
  if (typeof value === "number") return interpolateTranslation("{value, number}", { value }, lang);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  return "-";
};
