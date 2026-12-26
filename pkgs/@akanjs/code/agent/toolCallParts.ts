import { isRecord } from "akanjs/common";
import { codeAgentCallChars, type CodeAgentCallPart } from "../wire";

const maxParts = 200;
const maxDepth = 3;
const maxLabelChars = 80;
// An emoji's own joiners and selectors belong to a picture everybody sees, so a whole emoji is matched first and kept.
const emoji = String.raw`\p{ExtPict}(?:\uFE0F|\p{EMod})?(?:\u200D\p{ExtPict}(?:\uFE0F|\p{EMod})?)*`;
const unseen = new RegExp(String.raw`${emoji}|(?![\n\t])[\p{C}\p{DI}\u2028\u2029]`, "gu");
const cutMark = /⟨(?:U(?:\+[0-9A-F]*)?)?$|[\uD800-\uDBFF]$/;

/** Every character that draws nothing, or turns the text around it, written out as `⟨U+202E⟩`. */
export const visibleText = (text: string) => {
  let written = 0;
  const shown = text.replace(unseen, (found) => {
    if (/^\p{ExtPict}/u.test(found)) return found;
    written += 1;
    return `⟨U+${(found.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`;
  });
  return { shown, written };
};

interface Leaf {
  label: string;
  text: string;
}

const leavesOf = (value: unknown, label: string, depth: number): Leaf[] => {
  const nested = Array.isArray(value) && value.some(isRecord) ? value.map((item, at) => [`${at + 1}`, item]) : [];
  const fields = depth === maxDepth ? [] : isRecord(value) ? Object.entries(value) : nested;
  if (!fields.length)
    return [{ label, text: typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? String(value)) }];
  return fields.flatMap(([key, field]) => leavesOf(field, label ? `${label} · ${key}` : String(key), depth + 1));
};

const cut = (text: string, room: number) => (text.length <= room ? text : text.slice(0, room).replace(cutMark, ""));

/** The whole input of a call, a part for each of its fields, for the person who is asked about it. */
export const toolCallParts = (input: unknown, room = codeAgentCallChars): CodeAgentCallPart[] => {
  const leaves = leavesOf(input, "", 0);
  if (leaves.length > maxParts) {
    const rest = leaves.splice(maxParts - 1);
    leaves.push({ label: `${rest.length} more fields`, text: JSON.stringify(rest, null, 2) });
  }
  const parts = leaves.map(({ label, text }) => {
    const { shown, written } = visibleText(text);
    const name = visibleText(label.replaceAll("\n", " ")).shown || "input";
    return { label: name.length > maxLabelChars ? `${name.slice(0, maxLabelChars - 1)}…` : name, shown, written };
  });
  // Shortest first: a long field gives way to the short ones, so a path is never cut for the content beside it.
  let left = room;
  const kept = new Map(
    parts
      .toSorted((a, b) => a.shown.length - b.shown.length)
      .map((part, at) => {
        const text = cut(part.shown, Math.floor(left / (parts.length - at)));
        left -= text.length;
        return [part, text] as const;
      }),
  );
  return parts.map((part) => {
    const text = kept.get(part) ?? "";
    const omitted = part.shown.length - text.length;
    return {
      label: part.label,
      text,
      ...(omitted ? { omitted } : {}),
      ...(part.written ? { written: part.written } : {}),
    };
  });
};
