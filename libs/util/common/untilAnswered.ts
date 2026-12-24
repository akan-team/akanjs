import type { FetchPolicy } from "akanjs/common";

/** For what a page reads once, by itself, with nobody told when it fails: the read is sent until the network answers. */
export const untilAnswered = {
  timeout: 3_600_000,
  retry: { attempts: 10_000, min: 1_000, max: 8_000 },
} satisfies FetchPolicy;
