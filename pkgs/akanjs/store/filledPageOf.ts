import type { DataList } from "akanjs/base";
import { isQueryEqual } from "akanjs/common";
import type { BaseObject } from "akanjs/constant";
import { lastPageOf } from "./lastPageOf";
import type { SliceEntry } from "./modelActionContext";
import { modelStateAt } from "./modelState";

//? Of `ui/Load/sliceClaim.ts`, whose own declaration an app that draws no list does not load.
interface ListClaims {
  __AKAN_SLICE_CLAIMS__?: { holders: Map<string, { routed?: unknown[][] }> };
}

/**
 * The page to read where the one shown has no row left: the same while others wait behind it, or else the last there is.
 * `0` where nothing would come. A page that the route gave stays, as the address may name it.
 */
export const filledPageOf = (state: { [key: string]: unknown }, { slice, state: names }: SliceEntry["keys"]) => {
  const shown = (name: "queryArgsOfModel" | "pageOfModel" | "limitOfModel" | "sortOfModel") => state[names[name]];
  if ((state[names.modelList] as DataList<BaseObject>).length) return 0;
  const page = shown("pageOfModel") as number;
  const { count } = modelStateAt(state, names, "modelInsight");
  const counted = count > 0 ? lastPageOf(count, shown("limitOfModel") as number) : 0;
  const last = state[names.hasInsightOfModel] ? counted : state[names.hasMoreOfModel] ? page : page - 1;
  if (last >= page) return page;
  const view = [shown("queryArgsOfModel"), page, shown("limitOfModel"), shown("sortOfModel")];
  const { __AKAN_SLICE_CLAIMS__: claims } = globalThis as ListClaims;
  return claims?.holders.get(slice)?.routed?.some((given) => isQueryEqual(given, view)) ? 0 : last;
};
