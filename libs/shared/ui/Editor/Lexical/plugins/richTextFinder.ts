export interface RichTextSpan {
  start: number;
  end: number;
}

/** `breaks` are the offsets where a line or an inner block ends, which leave no character in the stored text. */
export interface RichBlockWords {
  text: string;
  breaks: readonly number[];
}

export type RichTextFound =
  | { span: RichTextSpan }
  | { problem: "missing" }
  | { problem: "many"; count: number }
  | { problem: "inside"; word: string };

interface SearchView {
  text: string;
  offsets: readonly number[];
}

/** Finds the one place in a block that words quoted by an agent stand for, or says why there is none to choose. */
export class RichTextFinder {
  static readonly #edgeQuotes = /^["'“”‘’«»]+|["'“”‘’«»]+$/g;
  static readonly #wordUnit = /[\p{L}\p{M}\p{N}_]/u;
  static readonly #hangul = /\p{Script=Hangul}/u;
  static readonly #hangulRun = /^\p{Script=Hangul}+/u;
  //? These scripts put no space between words, so a border tells nothing there.
  static readonly #unspaced =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
  //? Korean writes its particles onto the noun: `이사` is a whole word in `이사에서는` and not in `이사회`.
  static readonly #particles = new RegExp(
    `^들?(?:${[
      "(?:에게서|한테서|으로부터|로부터|으로서|로서|으로써|로써|에서|에게|한테|께서|으로|로|에|께|부터|까지|보다|처럼|같이|마다|조차|마저|밖에|대로|만큼|뿐|이랑|랑|하고|와|과)?(?:부터|까지|조차|마저|만|도)?(?:은|는|이|가|을|를|의|도|만)?",
      "이?나|이?란|이?라(?:고|는|면|서)?|이?든지",
      "이다|이며|이고|이지만|이면|인|인데|입니다|이에요|예요|(?:이었|였)(?:다|습니다|는데)",
    ].join("|")})$`,
    "u",
  );

  readonly #text: string;
  readonly #breaks: ReadonlySet<number>;
  readonly #views: readonly SearchView[];

  constructor({ text, breaks }: RichBlockWords) {
    this.#text = text;
    this.#breaks = new Set(breaks.filter((at) => at > 0 && at < text.length));
    const stored = { text, offsets: Array.from({ length: text.length + 1 }, (_, at) => at) };
    this.#views = this.#breaks.size ? [this.#broken(), stored] : [stored];
  }

  find(quoted: string): RichTextFound {
    const trimmed = quoted.trim();
    let word: string | null = null;
    for (const words of new Set([quoted, trimmed, trimmed.replace(RichTextFinder.#edgeQuotes, "")])) {
      if (!words.trim()) continue;
      for (const view of this.#views) {
        const spans = RichTextFinder.#spansIn(view, words);
        const whole = spans.filter((span) => this.#isWhole(span));
        const [only] = whole;
        if (only && whole.length === 1) return { span: only };
        if (whole.length) return { problem: "many", count: whole.length };
        if (spans[0]) word ??= this.#wordAround(spans[0]);
      }
    }
    return word === null ? { problem: "missing" } : { problem: "inside", word };
  }

  //? What a reader sees, and so what a selection quotes: a break is a space there.
  #broken(): SearchView {
    const offsets: number[] = [];
    let text = "";
    for (let at = 0; at < this.#text.length; at += 1) {
      if (this.#breaks.has(at)) {
        text += "\n";
        offsets.push(at);
      }
      text += this.#text.charAt(at);
      offsets.push(at);
    }
    return { text, offsets: [...offsets, this.#text.length] };
  }

  static #spansIn({ text, offsets }: SearchView, words: string): RichTextSpan[] {
    const source = words
      .split(/\s+/)
      .map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
      .join("\\s+");
    const pattern = new RegExp(source, "g");
    const spans = new Map<number, RichTextSpan>();
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const start = offsets[match.index];
      const end = offsets[match.index + match[0].length];
      if (start !== undefined && end !== undefined && !spans.has(end)) spans.set(end, { start, end });
      pattern.lastIndex = match.index + 1;
    }
    return [...spans.values()];
  }

  #isWhole({ start, end }: RichTextSpan) {
    return !this.#isJoined(start) && (!this.#isJoined(end) || this.#isParticled({ start, end }));
  }

  #isJoined(at: number) {
    if (at <= 0 || at >= this.#text.length || this.#breaks.has(at)) return false;
    const before = this.#text.slice(Math.max(0, at - 2), at);
    const after = this.#text.slice(at, at + 2);
    if ((/\d[.,]$/.test(before) && /^\d/.test(after)) || (/\d$/.test(before) && /^[.,]\d/.test(after))) return true;
    const left = [...before].at(-1) ?? "";
    const right = [...after][0] ?? "";
    if (!RichTextFinder.#wordUnit.test(left) || !RichTextFinder.#wordUnit.test(right)) return false;
    if (RichTextFinder.#unspaced.test(left) || RichTextFinder.#unspaced.test(right)) return false;
    return RichTextFinder.#hangul.test(left) === RichTextFinder.#hangul.test(right);
  }

  //? One syllable with a particle after it is as often another word: `사` in `사과`, `회` in `회의`.
  #isParticled({ start, end }: RichTextSpan) {
    if (!/\p{Script=Hangul}{2}$/u.test(this.#text.slice(start, end))) return false;
    const tail = this.#text.slice(end, this.#wordEnd(end));
    const [run = ""] = RichTextFinder.#hangulRun.exec(tail) ?? [];
    return RichTextFinder.#particles.test(run);
  }

  #wordEnd(from: number) {
    let end = from;
    while (this.#isJoined(end)) end += 1;
    return end;
  }

  #wordAround({ start, end }: RichTextSpan) {
    let from = start;
    while (this.#isJoined(from)) from -= 1;
    return this.#text.slice(from, this.#wordEnd(end));
  }
}
