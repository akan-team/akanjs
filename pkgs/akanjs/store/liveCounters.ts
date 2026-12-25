import { FIELD_META } from "akanjs/base";
import type { BaseInsight } from "akanjs/constant";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

/** Reads the counters of a live list, or `null` where `count` is the only one, which its events move by themselves. */
export const liveCountersOf = (list: SliceListContext) => {
  const { cnst, requests, namesOfSlice, queryArgsIn, fetchInsight, lastPageFrom } = list;
  if (!Object.entries(cnst.insight[FIELD_META]).some(([key, field]) => key !== "count" && field.getProps().accumulate))
    return null;
  const shownIn = (self: SetGet) => {
    const state = self.get() as { [key: string]: unknown };
    return {
      insight: state[namesOfSlice.modelInsight] as BaseInsight & { count: number },
      isCounted: state[namesOfSlice.hasInsightOfModel] as boolean,
      limit: state[namesOfSlice.limitOfModel] as number,
    };
  };
  return async (self: SetGet, signal: AbortSignal) => {
    const before = shownIn(self);
    if (!before.isCounted) return;
    const queryArgs = queryArgsIn(self);
    const read = requests.counters.begin();
    const answer = await fetchInsight(queryArgs, { untilAnswered: true, signal }).catch((error: unknown) => {
      if (signal.aborted) return null;
      throw error;
    });
    const { insight, isCounted, limit } = shownIn(self);
    const isOutdated = signal.aborted || requests.counters.hasReadSince(read) || queryArgsIn(self) !== queryArgs;
    if (!answer || isOutdated || !isCounted) return;
    // An event moved `count` meanwhile, which the answer may be older than; the read that event asked for settles it.
    const count = insight.count === before.insight.count ? answer.count : insight.count;
    self.set({
      [namesOfSlice.modelInsight]: new cnst.insight().set({ ...answer, count }),
      ...lastPageFrom(count, limit),
    });
    requests.counters.landed(read);
  };
};
