import { DraftStore, st } from "akanjs/store";
import { openSeqIn } from "../../store/openSeq";
import "../modelRuntime";

/** Stays the same while the form a page left is still the one in the store, opened by the same person. */
export const leftFormMark = (model: string) => {
  const { form, taken } = openSeqIn(st, model);
  return `${form}|${taken}|${DraftStore.identity()}`;
};
