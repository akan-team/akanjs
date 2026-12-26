import type { FetchPolicy } from "akanjs/common";

/** For what a page reads by itself, with nobody waiting; what it means is on `FetchPolicy.untilAnswered`. */
export const untilAnswered = { untilAnswered: true } satisfies FetchPolicy;
