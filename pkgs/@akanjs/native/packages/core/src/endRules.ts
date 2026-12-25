// What a native shell keeps of runs that ended badly, until a page of the app has sent it. The twins are
// AkanNativeEndRules.{swift,kt}; packages/core/vectors/ends.json runs against all three.

/**
 * How a run, or the page of one, ended: the app's native code crashed; it stopped answering and the system ended it
 * (`hang`); the system took it away for its memory while it was in front (`memory`); it never came up (`start`); the
 * page's own process ended or stopped answering (`page`); or it was gone without having quit and nothing says why (`unclean`).
 */
export type EndKind = "crash" | "hang" | "memory" | "start" | "page" | "unclean";

export interface RunEnd {
  kind: EndKind;
  /** The exception's class, the signal or the system's word for it: never a message, which may quote a person's data. */
  name: string;
  /** One frame to a line, "" where the system tells none. */
  stack: string;
  /** The app that ended, which an update may have replaced since. */
  version: string;
  build: string;
  /** The web bundle it ran, null for the app's own or an unknown one. */
  bundle: string | null;
  /** Milliseconds since the epoch, of the last time it happened. */
  at: number;
}

export interface KeptEnd extends RunEnd {
  /** Times it happened since it was last sent. */
  count: number;
  sentAt: number | null;
}

/** Different ends a device keeps, the oldest dropped first. */
export const ENDS_KEPT = 5;
/** An end nobody could be told of is dropped after this. */
export const ENDS_KEPT_FOR_MS = 14 * 86_400_000;
/** An app that crashes the same way at every start says so once in this time, with how often. */
export const ENDS_REPEAT_MS = 86_400_000;
/** What of a stack is kept: the report's own limit leaves room for the line before it. */
export const END_STACK_LIMIT = 3_500;

/** The lines of `stack` that fit END_STACK_LIMIT whole. */
export function endStack(stack: string): string {
  if (stack.length <= END_STACK_LIMIT) return stack;
  const cut = stack.lastIndexOf("\n", END_STACK_LIMIT);
  return stack.slice(0, cut < 0 ? END_STACK_LIMIT : cut);
}

const sameEnd = (a: RunEnd, b: RunEnd) =>
  a.kind === b.kind &&
  a.name === b.name &&
  a.stack === b.stack &&
  a.version === b.version &&
  a.build === b.build &&
  a.bundle === b.bundle;

/** `ends` with one more: the same end again is one entry that counts. */
export function noteEnd(ends: readonly KeptEnd[], end: RunEnd): KeptEnd[] {
  const noted = { ...end, stack: endStack(end.stack) };
  const known = ends.find((kept) => sameEnd(kept, noted));
  const next = known
    ? { ...known, at: Math.max(known.at, noted.at), count: known.count + 1 }
    : { ...noted, count: 1, sentAt: null };
  return [...ends.filter((kept) => kept !== known), next].sort((a, b) => a.at - b.at).slice(-ENDS_KEPT);
}

/** What a page is to send now. A `sentAt` ahead of `now` is a clock that was set back, and holds nothing up. */
export const endsToSend = (ends: readonly KeptEnd[], now: number): KeptEnd[] =>
  ends.filter(
    (end) =>
      end.count > 0 &&
      now - end.at < ENDS_KEPT_FOR_MS &&
      (end.sentAt === null || end.sentAt > now || now - end.sentAt >= ENDS_REPEAT_MS),
  );

/** `ends` once the ones that happened at `at` were sent; one that happened again since then is not among them. */
export const endsSent = (ends: readonly KeptEnd[], at: readonly number[], now: number): KeptEnd[] =>
  ends.map((end) => (at.includes(end.at) ? { ...end, count: 0, sentAt: now } : end));
