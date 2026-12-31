import type { BaseInsight } from "akanjs/constant";
import { askingToken, isOfFormerPerson } from "../client/sessionIdentity";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

/** Reads the counters of a live list as the `read`th, begun before the call. */
export const readLiveCounters = async (list: SliceListContext, self: SetGet, read: number, signal: AbortSignal) => {
  const { cnst, requests, namesOfSlice, queryArgsIn, fetchInsight, lastPageFrom } = list;
  const shown = () => {
    const state = self.get() as { [key: string]: unknown };
    return {
      insight: state[namesOfSlice.modelInsight] as BaseInsight & { count: number },
      isCounted: state[namesOfSlice.hasInsightOfModel] as boolean,
      limit: state[namesOfSlice.limitOfModel] as number,
    };
  };
  const before = shown();
  if (!before.isCounted || signal.aborted) return;
  const queryArgs = queryArgsIn(self);
  const asker = askingToken();
  const answer = await fetchInsight(queryArgs, { untilAnswered: true, signal }).catch((error: unknown) => {
    if (signal.aborted) return null;
    throw error;
  });
  const { insight, isCounted, limit } = shown();
  const isOutdated = signal.aborted || requests.counters.hasReadSince(read) || queryArgsIn(self) !== queryArgs;
  if (!answer || isOutdated || !isCounted || isOfFormerPerson(asker)) return;
  // An event moved `count` meanwhile, which the answer may be older than; the read that event asked for settles it.
  const count = insight.count === before.insight.count ? answer.count : insight.count;
  self.set({
    [namesOfSlice.modelInsight]: new cnst.insight().set({ ...answer, count }),
    ...lastPageFrom(count, limit),
  });
  requests.counters.landed(read);
};
