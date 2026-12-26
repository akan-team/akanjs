/** @internal A placeholder of a text: `{name}`, `{name, number}`, `{name, date, MMM D}`, `{name, plural, one {# item} other {# items}}`, or a form's `#`. */
export interface TextPlaceholder {
  name: string;
  /** The placeholder as it was written, shown when no value is given for it. */
  written: string;
  kind?: "number" | "date" | "plural" | "count";
  /** How a `date` is written: `short`, `medium`, `long`, or a dayjs format. */
  format?: string;
  forms?: Record<string, TextPart[]>;
}

/** @internal */
export type TextPart = string | TextPlaceholder;

/** A text whose quotes are masked, character for character, beside the text as it was written. */
interface Source {
  text: string;
  raw: string;
  /** Where each brace closes; `null` for a text that is read for its `{name}` alone. */
  closers: ReadonlyMap<number, number> | null;
}

const syntax = "{}#";
//? The marks are noncharacters, which no text holds: one for each of `syntax`, and the last for an apostrophe that quotes.
const firstMark = 0xfdd0;
const quote = String.fromCharCode(firstMark + syntax.length);

const masked = (raw: string) => {
  let text = "";
  let depth = 0;
  let isQuoted = false;
  for (let at = 0; at < raw.length; at++) {
    const char = raw.charAt(at);
    const next = raw.charAt(at + 1);
    if (char === "'" && next === "'") {
      text += `'${quote}`;
      at++;
    } else if (char === "'" && (isQuoted || next === "{" || next === "}" || (next === "#" && depth > 1))) {
      isQuoted = !isQuoted;
      text += quote;
    } else if (isQuoted && syntax.includes(char)) text += String.fromCharCode(firstMark + syntax.indexOf(char));
    else {
      if (!isQuoted && char === "{") depth++;
      if (!isQuoted && char === "}" && depth) depth--;
      text += char;
    }
  }
  return text;
};

const unmasked = (text: string) =>
  text.replace(/[\ufdd0-\ufdd3]/g, (mark) => syntax.charAt(mark.charCodeAt(0) - firstMark));

const head = /\{\s*([^\s{},]+)\s*,\s*(?:(number|date)\s*\}|date\s*,\s*([^{}]+)\}|plural\s*,)/y;
const dateTokens = /\[[^\]]*\]|YYYY|YY|M{1,4}|DD?|d{1,4}|HH?|hh?|[aA]|mm?|SSS|ss?|ZZ?/g;
//? A format of other letters, ICU's `yyyy` or a style dayjs has no words for, would be written letter by letter.
const isDateFormat = (format: string) =>
  /^(?:short|medium|long)$/.test(format) || !/[a-z]/i.test(format.replace(dateTokens, ""));
const formHead = /\s*(=\d+|zero|one|two|few|many|other)\s*\{/y;
const tail = /\s*\}/y;

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

const closersOf = (text: string) => {
  const closers = new Map<number, number>();
  const opened: number[] = [];
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "{") opened.push(at);
    const open = text[at] === "}" ? opened.pop() : undefined;
    if (open !== undefined) closers.set(open, at);
  }
  return closers;
};

const formattedAt = (source: Source, open: number) => {
  const { text, raw, closers } = source;
  const found = closers && matchAt(head, text, open);
  if (!closers || !found?.[1]) return null;
  const name = found[1];
  let at = open + found[0].length;
  const written = raw.slice(open, at);
  if (found[2]) return { placeholder: { name, written, kind: found[2] as "number" | "date" }, end: at };
  const format = found[3] && unmasked(found[3]).trim();
  if (format)
    return isDateFormat(format) ? { placeholder: { name, written, kind: "date" as const, format }, end: at } : null;
  const ranges = new Map<string, readonly [start: number, end: number]>();
  for (let form = matchAt(formHead, text, at); form?.[1]; form = matchAt(formHead, text, at)) {
    const start = at + form[0].length;
    const close = closers.get(start - 1);
    const selector = form[1].startsWith("=") ? `=${Number(form[1].slice(1))}` : form[1];
    if (close === undefined || ranges.has(selector)) return null;
    ranges.set(selector, [start, close]);
    at = close + 1;
  }
  const ended = matchAt(tail, text, at);
  if (!ended || !ranges.has("other")) return null;
  const end = at + ended[0].length;
  //? Read once the whole is known to be one: a broken one inside a broken one would be read twice at each depth.
  const forms = Object.fromEntries(
    [...ranges].map(([selector, range]) => [selector, partsBetween(source, ...range, true)]),
  );
  return { placeholder: { name, written: raw.slice(open, end), kind: "plural" as const, forms }, end };
};

const count: TextPlaceholder = { name: "", written: "#", kind: "count" };

const pushProse = (parts: TextPart[], { text, raw }: Source, start: number, end: number, isForm: boolean) => {
  const prose = text.slice(start, end);
  const pieces = isForm ? prose.split("#") : [prose];
  for (let idx = 0; idx < pieces.length; idx++) {
    const piece = pieces[idx];
    if (idx) parts.push(count);
    if (piece) parts.push(text === raw ? piece : unmasked(piece));
  }
};

function partsBetween(source: Source, start: number, end: number, isForm = false): TextPart[] {
  const { text, raw } = source;
  const parts: TextPart[] = [];
  let taken = start;
  let open = text.indexOf("{", start);
  while (open !== -1 && open < end) {
    //? Not `/{([^}]+)}/g`, which rescans to the end from each `{` no `}` follows; not `[^{}]`, which fills `{{name}}`.
    const close = text.indexOf("}", open + 1);
    if (close === -1 || close >= end) break;
    if (close === open + 1) {
      open = text.indexOf("{", close);
      continue;
    }
    const formatted = formattedAt(source, open);
    if (open > taken) pushProse(parts, source, taken, open, isForm);
    parts.push(formatted?.placeholder ?? { name: text.slice(open + 1, close), written: raw.slice(open, close + 1) });
    taken = formatted?.end ?? close + 1;
    open = text.indexOf("{", taken);
  }
  if (end > taken) pushProse(parts, source, taken, end, isForm);
  return parts;
}

/**
 * Reads the part of ICU MessageFormat a text can use. What cannot be read stays the text it is. A text that counts or
 * writes a number has ICU's quotes (`'#'`, `'{'`, `''`); one of `{name}` alone keeps its apostrophes as typed.
 *
 * @internal
 */
export const textPartsOf = (raw: string): TextPart[] => {
  if (raw.includes(",") && /,\s*(?:number|date|plural)\b/.test(raw)) {
    const text = raw.includes("'") ? masked(raw) : raw;
    const parts = partsBetween({ text, raw, closers: closersOf(text) }, 0, raw.length);
    if (parts.some((part) => typeof part !== "string" && part.kind)) return parts;
  }
  return partsBetween({ text: raw, raw, closers: null }, 0, raw.length);
};
