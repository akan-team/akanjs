export const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const source = value as Record<string, unknown>;
  // Dropped as JSON.stringify drops them, so a value hashes like the copy of it stored as JSON and read back.
  const entries = Object.keys(source)
    .filter((key) => !["undefined", "function", "symbol"].includes(typeof source[key]))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => `${JSON.stringify(key)}:${stableStringify(source[key])}`);
  return `{${entries.join(",")}}`;
};

/** FNV-1a in eight hex digits: tells values apart, and protects nothing. */
export const hash8 = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
};
