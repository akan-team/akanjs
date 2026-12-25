/** @internal A placeholder of a text: `{name}`, `{name, number}` or `{name, plural, one {# item} other {# items}}`. */
export interface TextPlaceholder {
  name: string;
  /** The placeholder as it was written, shown when no value is given for it. */
  written: string;
  kind?: "number" | "plural";
  forms?: Record<string, TextPart[]>;
}

/** @internal */
export type TextPart = string | TextPlaceholder;

const head = /\{\s*([^\s{},]+)\s*,\s*(?:(number)\s*\}|plural\s*,)/y;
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

const formattedAt = (text: string, open: number, closers: ReadonlyMap<number, number>) => {
  const found = matchAt(head, text, open);
  if (!found?.[1]) return null;
  const name = found[1];
  let at = open + found[0].length;
  if (found[2]) return { placeholder: { name, written: text.slice(open, at), kind: "number" as const }, end: at };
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
    [...ranges].map(([selector, range]) => [selector, partsBetween(text, ...range, closers)]),
  );
  return { placeholder: { name, written: text.slice(open, end), kind: "plural" as const, forms }, end };
};

function partsBetween(text: string, start: number, end: number, closers?: ReadonlyMap<number, number>): TextPart[] {
  const parts: TextPart[] = [];
  let taken = start;
  let open = text.indexOf("{", start);
  let known = closers;
  while (open !== -1 && open < end) {
    //? Not `/{([^}]+)}/g`, which rescans to the end from each `{` no `}` follows; not `[^{}]`, which fills `{{name}}`.
    const close = text.indexOf("}", open + 1);
    if (close === -1 || close >= end) break;
    if (close === open + 1) {
      open = text.indexOf("{", close);
      continue;
    }
    const name = text.slice(open + 1, close);
    if (name.includes(",")) known ??= closersOf(text);
    const formatted = known && name.includes(",") ? formattedAt(text, open, known) : null;
    if (open > taken) parts.push(text.slice(taken, open));
    parts.push(formatted?.placeholder ?? { name, written: text.slice(open, close + 1) });
    taken = formatted?.end ?? close + 1;
    open = text.indexOf("{", taken);
  }
  if (end > taken) parts.push(text.slice(taken, end));
  return parts;
}

//? A small part of ICU MessageFormat, which translators' tools write. What cannot be read stays the text it is, so a
//? brace in prose needs no quoting, and an apostrophe, which ICU quotes with, is an apostrophe.
/** @internal */
export const textPartsOf = (text: string): TextPart[] => partsBetween(text, 0, text.length);
