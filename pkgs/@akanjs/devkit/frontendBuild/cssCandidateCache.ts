import { stat } from "node:fs/promises";
import { FileSys } from "../util/fileSys";
import { readModuleSource } from "../util/moduleSource";
import { type BuildCacheStamp, buildCacheStamp, isBuildCacheStamp } from "./buildCacheStamp";

// A bracket may hold one nested bracket (`[&_[data-slot=x]]:p-2`, `has-[[aria-expanded=true]]:x`) or one quoted text with
// brackets of its own (`content-['[']`), or the candidate is cut at the inner `]` and the rule silently never compiles.
// Brackets hold no whitespace: a labelled tuple type scanned as a class compiles to a rule lightningcss cannot parse,
// and it then drops every variant rule.
const QUOTED = /\[(?:'(?:[^'\\\s]|\\\S)*'|"(?:[^"\\\s]|\\\S)*")\]/;
const BRACKET = /\[(?:[^[\]\s]|\[[^[\]\s]+\])+\]/;
// Parentheses pass only as Tailwind v4's variable shorthand, `(--x)`, `(length:--x)` or `(--x,calc(1px+(2px*3)))`, so
// `cn("flex")` still yields `flex` on its own.
const SHORTHAND = /\((?:[a-z-]+:)?--(?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+\)/;
const CHILDREN = /\*{1,2}(?=:)/;
const PLAIN = `(?:[\\w:/.-]|(?<=:)(?:[!@]|${CHILDREN.source}))*`;
// Tailwind's important mark stays on the candidate, leading (`!h-0`, `md:!h-0`) or trailing (`h-0!`): a candidate cut
// off it compiles without `!important`, silently. A trailing `!` followed by `=` or a word is code (`a !== b`,
// `ref!.x`), not a mark, as a `%` before a word is (`a1%b`).
const CANDIDATE_RE = new RegExp(
  [
    `!?-?(?:${CHILDREN.source}|[\\w@]|${QUOTED.source}|${BRACKET.source})${PLAIN}`,
    `(?:(?:${QUOTED.source}|${BRACKET.source}|${SHORTHAND.source})${PLAIN})*`,
    "(?:(?<=\\d)%(?!\\w))?(?:!(?![\\w=.([]))?",
  ].join(""),
  "g",
);

const QUOTED_TEXT_RE = /\\.|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g;
const PROPERTY_RE = /^!?\[-{0,2}[a-z_][\w-]*:/i;

// Tailwind takes any name for an arbitrary property, so a selector in code, `[hidden][data-id="a:b"]`, compiles to a
// rule with a bracket it never opened, and the build's optimizer then drops every variant rule after it.
const isSelector = (candidate: string) => {
  const bare = candidate.replace(QUOTED_TEXT_RE, (text) => "_".repeat(text.length));
  let depth = 0;
  let from = 0;
  for (let at = 0; at < bare.length; at++) {
    const char = bare[at];
    if (char === "[" || char === "(") depth++;
    else if (char === "]" || char === ")") depth--;
    else if (char === ":" && depth === 0) from = at + 1;
  }
  const utility = candidate.slice(from);
  return /^!?\[/.test(utility) && !PROPERTY_RE.test(utility);
};

interface CachedFile {
  mtimeMs: number;
  size: number;
  candidates: string[];
}

interface CacheFile extends BuildCacheStamp {
  version: number;
  files: Record<string, CachedFile>;
}

/** Tailwind candidates per source file, on disk: the batch worker that compiles CSS exits before the next save. */
export class CssCandidateCache {
  // Bump when the token regex or the entry shape changes, so stale extractions are not reused.
  static readonly #version = 9;
  readonly #path: string;
  readonly #stamp: BuildCacheStamp;
  readonly #entries = new Map<string, CachedFile>();
  #dirty = false;
  #reused = 0;
  #rescanned = 0;

  constructor(cachePath: string, stamp = buildCacheStamp([import.meta.path])) {
    this.#path = cachePath;
    this.#stamp = stamp;
  }

  get reused(): number {
    return this.#reused;
  }

  get rescanned(): number {
    return this.#rescanned;
  }

  async load(): Promise<this> {
    const raw = (await Bun.file(this.#path)
      .json()
      .catch(() => null)) as Partial<CacheFile> | null;
    if (raw?.version !== CssCandidateCache.#version || !isBuildCacheStamp(raw, this.#stamp) || !raw.files) return this;
    for (const [file, entry] of Object.entries(raw.files)) {
      if (typeof entry?.mtimeMs !== "number" || !Array.isArray(entry.candidates)) continue;
      this.#entries.set(file, entry);
    }
    return this;
  }

  // A read error propagates: an unreadable source is a broken build, not a cache miss.
  async candidatesFor(file: string): Promise<string[]> {
    const stats = await stat(file).catch(() => null);
    const cached = this.#entries.get(file);
    if (stats && cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
      this.#reused += 1;
      return cached.candidates;
    }
    const content = readModuleSource(file);
    const found = new Set(Array.from(content.matchAll(CANDIDATE_RE), (m) => m[0]));
    const candidates = [...found].filter((candidate) => !isSelector(candidate));
    this.#rescanned += 1;
    if (stats) {
      this.#entries.set(file, { mtimeMs: stats.mtimeMs, size: stats.size, candidates });
      this.#dirty = true;
    }
    return candidates;
  }

  // Each base path scans its own files into the same cache, so only an entry whose file is gone is dropped.
  async save(present: Set<string>): Promise<void> {
    const absent = [...this.#entries.keys()].filter((file) => !present.has(file));
    const exists = await Promise.all(absent.map((file) => Bun.file(file).exists()));
    absent.forEach((file, index) => {
      if (exists[index]) return;
      this.#entries.delete(file);
      this.#dirty = true;
    });
    if (!this.#dirty) return;
    this.#dirty = false;
    const files: Record<string, CachedFile> = {};
    for (const [file, entry] of this.#entries) files[file] = entry;
    // An unwritable cache is a slow build, not a failed one: a read-only checkout must still compile.
    await FileSys.writeTextAtomic(
      this.#path,
      JSON.stringify({ version: CssCandidateCache.#version, ...this.#stamp, files } satisfies CacheFile),
    ).catch(() => undefined);
  }
}
