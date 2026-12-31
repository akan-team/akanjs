"use client";
import { DataList } from "akanjs/base";
import { type DynamicRecord, isQueryEqual, lowerlize } from "akanjs/common";
import { type BaseInsight, type BaseObject, ConstantRegistry, withSharedInstances } from "akanjs/constant";
import type { ServerInit, SliceMeta } from "akanjs/fetch";
import { lastPageOf } from "../../store/lastPageOf";
import { RowChanges } from "../../store/rowChanges";
import { accountOfNow } from "../../webkit/askerOfNow";
import { modelStateNow } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";

export interface SliceView {
  queryArgs: object[];
  page: number;
  limit: number;
  sort: string;
  insight: boolean;
}

//* Only an app keeps a page behind the one in front. The condition is written out in each place, as a bundler folds no
//* constant that names it, and a web bundle carried all of this otherwise.

/** All a slice shows of one list. */
export interface SliceWindow extends SliceView {
  list: DataList<BaseObject>;
  counted: BaseInsight;
  lastPage: number;
  hasMore: boolean;
  isCumulative: boolean;
  initAt: Date;
  /** The rows a person ticked; not known of a list that was only rendered. */
  chosen?: DataList<BaseObject>;
}

/** A window that a page goes on drawing while the slice holds another. */
export interface KeptWindow extends SliceWindow {
  /** Whom its rows were read for; not known outside a page stack, where no page is kept. */
  asker?: string;
  /** The last row change it has. */
  mark?: number;
}

export const viewOfStore = (slice: Pick<SliceMeta, "refName" | "sliceName">): SliceView => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  return {
    queryArgs: modelStateNow(namesOfSlice, "queryArgsOfModel") as object[],
    page: modelStateNow(namesOfSlice, "pageOfModel"),
    limit: modelStateNow(namesOfSlice, "limitOfModel"),
    sort: modelStateNow(namesOfSlice, "sortOfModel"),
    insight: modelStateNow(namesOfSlice, "hasInsightOfModel"),
  };
};

export const windowOfStore = (slice: Pick<SliceMeta, "refName" | "sliceName">): SliceWindow => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  return {
    ...viewOfStore(slice),
    list: modelStateNow(namesOfSlice, "modelList"),
    counted: modelStateNow(namesOfSlice, "modelInsight"),
    lastPage: modelStateNow(namesOfSlice, "lastPageOfModel"),
    hasMore: modelStateNow(namesOfSlice, "hasMoreOfModel"),
    isCumulative: modelStateNow(namesOfSlice, "isCumulativeOfModel"),
    initAt: modelStateNow(namesOfSlice, "modelInitAt"),
    chosen: modelStateNow(namesOfSlice, "modelSelection"),
  };
};

/** What a page was rendered with. */
export const windowOfInit = <RefName extends string, Light extends { id: string }>(
  init: ServerInit<RefName, Light>,
  asker: string | undefined,
): KeptWindow => {
  const { refName, sliceName } = init;
  const { names } = sliceNamesOf(lowerlize(refName), sliceName);
  const given = init as DynamicRecord;
  const light = ConstantRegistry.getDatabase(refName).light;
  const models = given[names.modelObjList] as Light[];
  const insight = given[names.modelObjInsight] as BaseInsight | null;
  const list = new DataList(withSharedInstances(() => models.map((model) => new light().set(model) as BaseObject)));
  return {
    list,
    // `{ insight: false }` skips the aggregate query, so the rows in hand are the whole count there is to seed.
    counted: countedAs(init, insight ?? { count: list.length }),
    insight: insight !== null,
    initAt: given[names.modelInitAt] as Date,
    page: given[names.pageOfModel] as number,
    lastPage: given[names.lastPageOfModel] as number,
    limit: given[names.limitOfModel] as number,
    hasMore: given[names.hasMoreOfModel] as boolean,
    // The route rendered one window, so what the store accumulated under previous args is off screen.
    isCumulative: false,
    queryArgs: given[names.queryArgsOfModel] as object[],
    sort: given[names.sortOfModel] as string,
    ...(process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && asker !== undefined ? { asker, mark: RowChanges.mark() } : {}),
  };
};

export const keptWindowOf = (window: SliceWindow, asker = accountOfNow()): KeptWindow => ({
  ...window,
  asker,
  mark: RowChanges.mark(),
});

//* The ticks go with their query: an action on them would reach rows of a list that is not on the screen.
const chosenPatchOf = (
  slice: Pick<SliceMeta, "refName" | "sliceName">,
  { queryArgs, list, chosen = new DataList() }: SliceWindow,
) => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const ticked: DataList<BaseObject> = modelStateNow(namesOfSlice, "modelSelection");
  const isOther = isUnread(list) || !isQueryEqual(modelStateNow(namesOfSlice, "queryArgsOfModel"), queryArgs);
  return isOther && ticked.length + chosen.length > 0 ? { [namesOfSlice.modelSelection]: chosen } : {};
};

const patchOf = (names: ReturnType<typeof sliceNamesOf>["namesOfSlice"], window: SliceWindow) => ({
  [names.modelList]: window.list,
  [names.modelInitList]: window.list,
  [names.modelInitAt]: window.initAt,
  [names.modelListLoading]: false,
  [names.modelInsight]: window.counted,
  [names.hasInsightOfModel]: window.insight,
  [names.pageOfModel]: window.page,
  [names.lastPageOfModel]: window.lastPage,
  [names.limitOfModel]: window.limit,
  [names.hasMoreOfModel]: window.hasMore,
  [names.isCumulativeOfModel]: window.isCumulative,
  //? The answer to a read of what was shown before is dropped where the arguments are another array.
  [names.queryArgsOfModel]: [...window.queryArgs],
  [names.sortOfModel]: window.sort,
});

export const storePatchOf = (slice: Pick<SliceMeta, "refName" | "sliceName">, window: SliceWindow) => ({
  ...patchOf(sliceNamesOf(lowerlize(slice.refName), slice.sliceName).namesOfSlice, window),
  ...chosenPatchOf(slice, window),
});

export const signatureOf = ({ queryArgs, page, limit, sort }: SliceView) =>
  JSON.stringify([queryArgs, page, limit, sort]);

const countedAs = (slice: Pick<SliceMeta, "refName" | "sliceName">, counted: object) =>
  new (ConstantRegistry.getDatabase(slice.refName).insight)().set(counted) as unknown as BaseInsight;

//? The same window drawn twice hands its rows the same list, or each draw would take them for new ones.
const latest = new WeakMap<KeptWindow, KeptWindow>();
export const latestOf = (slice: Pick<SliceMeta, "refName" | "sliceName">, window: KeptWindow): KeptWindow => {
  const held = latest.get(window) ?? window;
  if (held.mark === undefined) return held;
  const list = RowChanges.patched(slice.refName, held.list, held.mark);
  const chosen = held.chosen && RowChanges.patched(slice.refName, held.chosen, held.mark);
  if (list === held.list && chosen === held.chosen) return held;
  const count = held.counted.count - (held.list.length - list.length);
  const counted = countedAs(slice, { ...held.counted, count });
  const next = { ...held, list, chosen, counted, lastPage: lastPageOf(count, held.limit), mark: RowChanges.mark() };
  latest.set(window, next);
  return next;
};

const unread = new WeakSet<object>();
const unreadLists = new WeakMap<object, DataList<BaseObject>>();
/** An empty list in the place of rows somebody else may not see: nothing is known yet of what it holds. */
const unreadListFor = (list: DataList<BaseObject>) => {
  if (unread.has(list)) return list;
  const empty = unreadLists.get(list) ?? new DataList<BaseObject>();
  unread.add(empty);
  unreadLists.set(list, empty);
  return empty;
};

export const isUnread = (list: object) => unread.has(list);

export const unreadOf = <Window extends SliceWindow>(
  slice: Pick<SliceMeta, "refName" | "sliceName">,
  window: Window,
): Window => ({
  ...window,
  list: unreadListFor(window.list),
  counted: countedAs(slice, { count: 0 }),
  lastPage: 1,
  hasMore: false,
  isCumulative: false,
  initAt: new Date(0),
  chosen: new DataList(),
});

export const isOfAnother = ({ asker }: { asker?: string }) =>
  process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && asker !== undefined && asker !== accountOfNow();

/** What a page draws of a window it kept. */
export const drawnOf = (slice: Pick<SliceMeta, "refName" | "sliceName">, window: KeptWindow): KeptWindow => {
  if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return window;
  return isOfAnother(window) ? unreadOf(slice, window) : latestOf(slice, window);
};
