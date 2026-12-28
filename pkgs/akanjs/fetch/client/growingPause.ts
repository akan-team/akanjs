export interface GrowingPause {
  pauseMs: number;
  /** On the clock of `performance.now()`. */
  until: number;
}

const pauseOf = (pauseMs: number): GrowingPause => ({ pauseMs, until: performance.now() + pauseMs });

/** The pause after another turn: a second at first, then twice the last one, up to a minute. */
export const grown = ({ pauseMs }: GrowingPause) => pauseOf(Math.min(60_000, pauseMs * 2 || 1_000));

/** The pause as it stands, from now on: a turn may have taken longer than it. */
export const begunAnew = ({ pauseMs }: GrowingPause) => pauseOf(pauseMs || 1_000);
