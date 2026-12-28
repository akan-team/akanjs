export interface GrowingPause {
  pauseMs: number;
  /** On the clock of `performance.now()`. */
  until: number;
}

/** The pause after another turn: a second at first, then twice the last one, up to a minute. */
export const grown = ({ pauseMs }: GrowingPause): GrowingPause => {
  const nextMs = Math.min(60_000, pauseMs * 2 || 1_000);
  return { pauseMs: nextMs, until: performance.now() + nextMs };
};
