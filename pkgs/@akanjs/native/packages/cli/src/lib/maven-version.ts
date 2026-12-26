// Gradle's version order (docs.gradle.org/current/userguide/dependency_versions.html): parts split at . - _ + and
// between digits and letters, a number beats a word, and dev < other words < rc < snapshot < final < ga < release < sp.

const WORDS: Record<string, number> = { dev: -1, rc: 1, snapshot: 2, final: 3, ga: 4, release: 5, sp: 6 };
const partsOf = (version: string) =>
  version.split(/[.\-_+]|(?<=\d)(?=[a-zA-Z])|(?<=[a-zA-Z])(?=\d)/).filter((part) => part !== "");
const isNumber = (part: string) => /^\d+$/.test(part);

function compareParts(a: string, b: string): number {
  if (isNumber(a) !== isNumber(b)) return isNumber(a) ? 1 : -1;
  if (isNumber(a)) return Number(BigInt(a) > BigInt(b)) - Number(BigInt(a) < BigInt(b));
  const rank = (WORDS[a.toLowerCase()] ?? 0) - (WORDS[b.toLowerCase()] ?? 0);
  return rank || Number(a > b) - Number(a < b);
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [partsOf(a), partsOf(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i], y[i]];
    if (p === undefined) return isNumber(q ?? "") ? -1 : 1;
    if (q === undefined) return isNumber(p) ? 1 : -1;
    const order = compareParts(p, q);
    if (order) return Math.sign(order);
  }
  return 0;
}

export const highest = (versions: Iterable<string>) =>
  [...versions].reduce((top, version) => (compareVersions(version, top) > 0 ? version : top));

export interface VersionAsk {
  /** The version to use at least; none when only a range was given. */
  version?: string;
  /** "[1.2]" or "[1.0,2.0)": the version used has to be inside. */
  within?: string;
  /** Taken when nobody asks for a version. */
  prefers?: string;
  /** Versions, ranges or "1.+" that the version used must not be. */
  rejects?: string[];
}

const RANGE = /^([[\](])([^,[\]()]*)(?:(,)([^,[\]()]*))?([\])[])$/;

export function parseVersion(text: string | undefined): VersionAsk {
  if (!text) return {};
  const range = RANGE.exec(text);
  if (range) return !range[3] && range[2] ? { version: range[2], within: text } : { within: text };
  if (/\+$|^latest\./i.test(text) || /^(LATEST|RELEASE)$/.test(text) || /[[\](),]/.test(text)) return { within: text };
  return { version: text };
}

export function isWithin(version: string, range: string): boolean {
  const match = RANGE.exec(range);
  if (!match) return false;
  const [, open, low = "", comma, high = "", close] = match;
  if (!comma) return compareVersions(version, low) === 0;
  const fromLow = low ? compareVersions(version, low) : 1;
  const toHigh = high ? compareVersions(version, high) : -1;
  return (open === "[" ? fromLow >= 0 : fromLow > 0) && (close === "]" ? toHigh <= 0 : toHigh < 0);
}

/** Lottie rejects "_", which is no version of anything: an entry counts only for the version it means. */
export const isRejected = (version: string, { rejects = [] }: VersionAsk) =>
  rejects.some((rejected) => {
    if (RANGE.test(rejected)) return isWithin(version, rejected);
    if (rejected.endsWith("+")) return version.startsWith(rejected.slice(0, -1));
    return compareVersions(version, rejected) === 0;
  });
