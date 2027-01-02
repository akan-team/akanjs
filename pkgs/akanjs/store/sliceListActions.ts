import { DataList } from "akanjs/base";
import { type DynamicRecord, type FetchPolicy, isQueryEqual } from "akanjs/common";
import { type BaseInsight, type BaseObject, MAX_PAGE_SIZE, resolvePageLimit } from "akanjs/constant";
import type { BaseFilterSortKey, FilterInstance } from "akanjs/document";
import type { FetchInitForm } from "akanjs/fetch";
import { askingToken, isOfFormerPerson } from "../client/sessionIdentity";
import { LiveReads } from "../fetch/client/liveReads";
import { ReadRound } from "../fetch/client/readRound";
import { expandQueryArgs, normalizeQueryArgs } from "../fetch/client/sliceQueryArgs";
import { filledPageOf } from "./filledPageOf";
import { lastPageOf } from "./lastPageOf";
import { LiveRoomWatch } from "./liveRoomWatch";
import type { ModelActionContext, SliceEntry } from "./modelActionContext";
import { noteGiven } from "./newFormOf";
import { withNextRows } from "./nextRows";
import { SliceRequest, type SliceWindow } from "./SliceRequest";
import { type ShownRows, ToldRows } from "./ToldRows";
import type { SetGet } from "./types";
import { withPushedOut } from "./withPushedOut";

type Input = BaseObject;
type Full = BaseObject;
type Light = BaseObject;
type Filter = FilterInstance;
type Sort = BaseFilterSortKey;
interface Insight {
  count: number;
}

interface WindowRead {
  /** How many rows a loaded-more list holds, all of which are read again. */
  loadedLength?: number;
  isRefresh?: boolean;
  clearsSelection: boolean;
  countsRows: boolean;
  patch?: (modelList: DataList<Light>, requestedAt: Date) => object;
}

const isSameWindow = (a: SliceWindow, b: SliceWindow) => isQueryEqual({ ...a, insight: b.insight }, b);
const isRefusal = (error: unknown) => [401, 403].includes((Object(error) as { statusCode: number }).statusCode);
const servedOf = (limit: number) => resolvePageLimit(limit, MAX_PAGE_SIZE);

/** A list that holds no rows; its arguments, and when it was last read, stay as they are. */
const emptyListOf = ({ state: names }: SliceEntry["keys"], insight: object) => ({
  [names.modelList]: new DataList(),
  [names.modelInitList]: new DataList(),
  [names.modelSelection]: new DataList(),
  [names.modelInsight]: insight,
  [names.pageOfModel]: 1,
  [names.lastPageOfModel]: 1,
  [names.hasMoreOfModel]: false,
  [names.isCumulativeOfModel]: false,
});

/** With whose token each list was last read, by its first rows; not known of one that came with its page. */
const askers = new WeakMap<object, string | undefined>();

// One answer holds `MAX_PAGE_SIZE` rows at most, so a longer loaded-more list is read again part by part.
const readLoaded = async (read: (skip: number, take: number) => Promise<Light[]>, loadedLength: number) => {
  let part = await read(0, Math.min(loadedLength, MAX_PAGE_SIZE));
  let rows = part;
  while (part.length === MAX_PAGE_SIZE && rows.length < loadedLength) {
    part = await read(rows.length, Math.min(loadedLength - rows.length, MAX_PAGE_SIZE));
    rows = LiveReads.carry(rows, [...rows, ...part]);
  }
  return rows;
};

/** For what the rows in hand are held back for: it is not waited for as the first answer is. */
const secondRead = { untilAnswered: false, timeout: 10_000 } satisfies FetchPolicy;

/** Reads which rows are on screen, and of which arguments. */
const shownListOf = ({ state: names }: SliceEntry["keys"], roomArgsOf: (queryArgs: unknown[]) => unknown[]) => {
  const queryArgsIn = (self: SetGet) => (self.get() as { [key: string]: any })[names.queryArgsOfModel] as object[];
  let signed: { queryArgs: object[]; signature: string } | null = null;
  /** The live room the rows on screen are of; written once for each arguments, as every event asks. */
  const signatureIn = (self: SetGet) => {
    const queryArgs = queryArgsIn(self);
    if (signed?.queryArgs !== queryArgs) signed = { queryArgs, signature: JSON.stringify(roomArgsOf(queryArgs)) };
    return signed.signature;
  };
  const shownIn = (self: SetGet): ShownRows => {
    const state = self.get() as { [key: string]: any };
    const { modelInitList, queryArgsOfModel, pageOfModel, limitOfModel, sortOfModel } = names;
    return {
      window: [modelInitList, queryArgsOfModel, pageOfModel, limitOfModel, sortOfModel].map((name) => state[name]),
      rows: (state[names.modelList] as DataList<Light>).values,
      count: (state[names.modelInsight] as Insight).count,
    };
  };
  //? Its first rows stay the same object as events and further pages change the list.
  const firstRowsIn = (self: SetGet) => (self.get() as { [key: string]: any })[names.modelInitList] as object;
  const askedAs = (self: SetGet, asker: string | undefined) => void askers.set(firstRowsIn(self), asker);
  /** Whether the rows on screen were read for somebody whom another person has taken the place of. */
  const isFormersIn = (self: SetGet) => isOfFormerPerson(askers.get(firstRowsIn(self)));
  /** With whose token the rows on screen were read, or `given` where they came with the page. */
  const askerIn = (self: SetGet, given: string | undefined) => {
    const rows = firstRowsIn(self);
    return askers.has(rows) ? askers.get(rows) : given;
  };
  return { queryArgsIn, signatureIn, shownIn, askedAs, askerIn, isFormersIn };
};

const windowOf = (state: { [key: string]: any }, { state: names }: SliceEntry["keys"]): SliceWindow => ({
  queryArgs: state[names.queryArgsOfModel],
  page: state[names.pageOfModel],
  limit: state[names.limitOfModel],
  sort: state[names.sortOfModel],
  insight: state[names.hasInsightOfModel],
});

/** The two requests of a list: its rows, and what is counted over all of them. */
const listFetchesOf = (fetch: ModelActionContext["fetch"], { keys, slice }: Pick<SliceEntry, "keys" | "slice">) => {
  const fetchList = (queryArgs: unknown[], skip: number, limit: number, sort: Sort, options?: object) =>
    (fetch[keys.endpoint.list] as (...args: any[]) => Promise<Light[]>)(
      ...expandQueryArgs(queryArgs, slice.args),
      skip,
      limit,
      sort,
      options,
    );
  const fetchInsight = (queryArgs: unknown[], options?: object) =>
    (fetch[keys.endpoint.insight] as (...args: any[]) => Promise<Insight & BaseInsight>)(
      ...expandQueryArgs(queryArgs, slice.args),
      options,
    );
  return { fetchList, fetchInsight };
};

export const sliceListContextOf = (ctx: ModelActionContext, { keys, slice }: SliceEntry) => {
  const { fetch } = ctx;
  // One ticket per slice: every action below writes the same list.
  const requests = new SliceRequest(() => fetch.instance?.http);
  // One room per slice, not per component: a second room would apply every event to the one list twice.
  const room = new LiveRoomWatch();
  const told = new ToldRows();
  const roomArgsOf = (queryArgs: unknown[]) => expandQueryArgs(normalizeQueryArgs(queryArgs, slice.args), slice.args);
  const namesOfSlice = { ...keys.state, ...keys.action };
  const lastPageFrom = (count: number, limit: number) => ({
    [namesOfSlice.lastPageOfModel]: lastPageOf(count, limit),
  });
  const { fetchList, fetchInsight } = listFetchesOf(fetch, { keys, slice });
  const insightOf = (modelObjInsight: (Insight & BaseInsight) | null, modelDataList: Light[]) =>
    modelObjInsight ??
    (new ctx.cnst.insight().set({ count: modelDataList.length }) as unknown as Insight & BaseInsight);
  const { queryArgsIn, signatureIn, shownIn, askedAs, askerIn, isFormersIn } = shownListOf(keys, roomArgsOf);
  // What the store shows, and what was last asked for: an action moves on from the second, as if it had landed.
  const windowsOf = (self: SetGet) => {
    const state = self.get() as { [key: string]: any };
    const shown = windowOf(state, keys);
    // Arguments a page has seeded since own the slice, so what was asked before them is not built on.
    return { state, shown, asked: requests.asked?.over === shown.queryArgs ? requests.asked.window : shown };
  };
  // A row stamped stale while the request ran may be missing from its rows, so they are read once more, and only once.
  const loadWindow = async (
    self: SetGet,
    next: SliceWindow,
    options: FetchPolicy | undefined,
    { loadedLength = 0, isRefresh = false, clearsSelection, countsRows, patch }: WindowRead,
  ) => {
    if (options?.signal?.aborted) return requests.endSpent(options.signal);
    self.set({ [namesOfSlice.modelListLoading]: true, [namesOfSlice.isRefreshingOfModel]: isRefresh });
    const asked = { window: next, over: queryArgsIn(self), counts: countsRows };
    const { ticket, signal, dispose, endsQuietly } = requests.claim(options?.signal, asked);
    let isForNextPerson = false;
    const { rows: held, count: heldCount } = shownIn(self);
    const read = (from: number, take: number, policy: FetchPolicy = {}) => {
      const skip = (next.page - 1) * next.limit + from;
      return fetchList(next.queryArgs, skip, take, next.sort, { ...options, ...policy, signal });
    };
    try {
      for (let round = 0; round < 2; round += 1) {
        // Taken before the request: a write stamped while it runs may be missing from the rows it returns.
        const requestedAt = new Date();
        // Rows read for another page or sort bring their count too where an event still waits for one.
        const counts = countsRows || (next.insight && requests.isCountOwed);
        const isCounted = counts || !next.insight;
        const begun = requests.rows.begin();
        const counting = counts && next.insight ? requests.counters.begin() : null;
        const { covering } = room;
        const queryArgs = queryArgsIn(self);
        const asker = askingToken();
        const loaded = await Promise.all([
          loadedLength ? readLoaded(read, loadedLength) : read(0, next.limit),
          counting ? fetchInsight(next.queryArgs, { ...options, signal }) : null,
        ]);
        // Arguments seeded meanwhile, as by a `Load.Units` of another page, own the slice now.
        const isOver = () => !requests.isCurrent(ticket) || queryArgsIn(self) !== queryArgs;
        if (isOver()) return;
        const [answer, counted] = loaded;
        // Off the rows, not the insight count: that is absent under `{ insight: false }` and drifts with live events.
        const isFull = answer.length >= (loadedLength || servedOf(next.limit));
        const grownBy = counted ? counted.count - heldCount : 0;
        const isSameReader = !isOfFormerPerson(asker) && !isFormersIn(self);
        const { rows, hasMore } =
          isFull && isRefresh && loadedLength && slice.live && isSameReader
            ? await withPushedOut(answer, { held, grownBy, read: (from, take) => read(from, take, secondRead) })
            : { rows: answer, hasMore: isFull };
        if (isOver() || endsQuietly()) return;
        if (isOfFormerPerson(asker)) {
          if (!askingToken()) return;
          //? A visitor's token may name them as a person's does: whoever signs in is not left with an empty list.
          isForNextPerson = true;
          askedAs(self, asker);
          round = -1;
          continue;
        }
        const modelList = new DataList(rows);
        const modelInsight: Insight = counts
          ? insightOf(counted, rows)
          : (self.get() as { [key: string]: any })[namesOfSlice.modelInsight];
        self.set({
          [namesOfSlice.modelList]: modelList,
          [namesOfSlice.modelInsight]: modelInsight,
          [namesOfSlice.hasInsightOfModel]: next.insight,
          ...lastPageFrom(modelInsight.count, next.limit),
          [namesOfSlice.hasMoreOfModel]: hasMore,
          [namesOfSlice.queryArgsOfModel]: next.queryArgs,
          [namesOfSlice.pageOfModel]: next.page,
          [namesOfSlice.limitOfModel]: next.limit,
          [namesOfSlice.sortOfModel]: next.sort,
          [namesOfSlice.isCumulativeOfModel]: loadedLength > 0,
          ...(clearsSelection || isFormersIn(self) ? { [namesOfSlice.modelSelection]: new DataList() } : {}),
          ...patch?.(modelList, requestedAt),
        });
        askedAs(self, asker);
        const state = self.get() as { [key: string]: any };
        if (slice.live) {
          requests.rows.landed(begun);
          requests.isCountBehind = !isCounted;
          requests.isOverfull = false;
          if (counting) requests.counters.landed(counting);
          if (isCounted) told.counted(begun);
          told.loaded(shownIn(self));
          const seed = state[namesOfSlice.modelInitList] as object;
          const begunAt = requestedAt.getTime();
          const isCovered = room.loaded(loaded, { covering, signature: signatureIn(self), seed, isCounted, begunAt });
          //? A socket that was silent is told of what these rows hold already, so a cut one reads again unless it answers.
          if (isCovered) fetch.instance?.ws?.askSince(begunAt);
        }
        const staleAt = state[namesOfSlice.modelStaleAt] as Date;
        if (staleAt.getTime() <= requestedAt.getTime()) return;
      }
    } catch (error) {
      if (endsQuietly()) return;
      if (isFormersIn(self) && queryArgsIn(self) === asked.over)
        self.set({ ...emptyListOf(keys, insightOf(null, [])), [ctx.names.modelOperation]: "sleep" });
      //? Whoever signed in did not ask for the list of the one before: that they may not see it is no failure of theirs.
      if (!isForNextPerson || !isRefusal(error)) throw error;
    } finally {
      dispose();
      if (requests.isCurrent(ticket)) {
        requests.asked = null;
        self.set({ [namesOfSlice.modelListLoading]: false, [namesOfSlice.isRefreshingOfModel]: false });
      }
    }
  };
  return {
    ...ctx,
    keys,
    slice,
    requests,
    room,
    told,
    roomArgsOf,
    namesOfSlice,
    lastPageFrom,
    fetchList,
    fetchInsight,
    queryArgsIn,
    signatureIn,
    shownIn,
    askerIn,
    windowsOf,
    loadWindow,
  };
};

export type SliceListContext = ReturnType<typeof sliceListContextOf>;

const moveSlice = async <Key extends keyof SliceWindow>(
  { windowsOf, loadWindow, requests }: SliceListContext,
  self: SetGet,
  key: Key,
  value: SliceWindow[Key],
  options: FetchPolicy | undefined,
  page = 1,
) => {
  const { shown, asked } = windowsOf(self);
  const isKept = isQueryEqual(asked[key], value);
  if (isKept && isQueryEqual(shown[key], value)) return;
  const next = isKept ? asked : { ...asked, page, [key]: value };
  const isOtherQuery = !isQueryEqual([next.queryArgs, next.insight], [shown.queryArgs, shown.insight]);
  // A load in flight that was to count the rows is cut off by this one.
  const countsRows = isOtherQuery || !!requests.asked?.counts;
  await loadWindow(self, next, options, { clearsSelection: isOtherQuery, countsRows });
};

const freshLoad = Symbol("freshLoad");
/** Asks a refresh for the rows alone, where nothing that happened since the count was read can have changed it. */
export const rowsAlone = Symbol("rowsAlone");

export const sliceLoadActionsOf = (list: SliceListContext) => {
  const { cnst, names, keys, slice, requests, namesOfSlice, windowsOf, loadWindow } = list;
  return {
    [namesOfSlice.initModel]: async function (
      this: SetGet,
      ...args: [...args: any[], initForm: FetchInitForm<Input, Filter> & FetchPolicy]
    ) {
      const initForm = {
        invalidate: false,
        insight: true,
        ...(args[slice.args.length] ?? {}),
      } as FetchInitForm<Input, Filter> & FetchPolicy;
      const queryArgs = args.slice(0, slice.args.length);
      const given = initForm.default ?? {};
      const defaultModel = noteGiven(new cnst.full().set(given) as unknown as Full, given);
      if (!initForm.signal?.aborted) this.set({ [names.defaultModel]: defaultModel });
      await ((this as unknown as DynamicRecord)[namesOfSlice.refreshModel] as (...args: any[]) => Promise<void>)({
        ...initForm,
        queryArgs,
        [freshLoad]: true,
      });
    },
    [namesOfSlice.refreshModel]: async function (
      this: SetGet,
      initForm: FetchInitForm<Input, Filter> &
        FetchPolicy & { queryArgs?: any[]; [freshLoad]?: boolean; [rowsAlone]?: boolean } = {},
    ) {
      const args = initForm.queryArgs ?? [];
      const { state, shown, asked } = windowsOf(this);
      const filledPage = () => (initForm.page !== undefined || requests.isOpen ? 0 : filledPageOf(this.get(), keys));
      const queryArgs = normalizeQueryArgs([...args, ...asked.queryArgs.slice(args.length)], slice.args) as object[];
      const {
        default: defaultFromInitForm,
        insight = asked.insight,
        page = filledPage() || asked.page,
        limit = asked.limit,
        sort = asked.sort,
        invalidate = true,
        queryArgs: queryArgsFromInitForm,
        [freshLoad]: fresh = false,
        [rowsAlone]: isUncounted = false,
        ...fetchPolicy
      } = initForm;
      const next = { queryArgs, page, limit, sort, insight: insight !== false };
      const modelOperation = state[names.modelOperation] as string;
      const isShown = isSameWindow(next, shown);
      if (!invalidate && !["sleep", "reset"].includes(modelOperation) && isShown && isSameWindow(next, asked)) return;
      if (!fresh) ReadRound.begin();
      // A cumulative list refetches every loaded row, or it would collapse back to the first page.
      const isCumulative = !fresh && isSameWindow(asked, shown) && (state[namesOfSlice.isCumulativeOfModel] as boolean);
      const patch = (modelList: DataList<Light>, requestedAt: Date) => ({
        [namesOfSlice.modelInitList]: modelList,
        [namesOfSlice.modelInitAt]: requestedAt,
        [names.modelOperation]: "idle",
      });
      await loadWindow(this, next, fetchPolicy, {
        loadedLength: isCumulative
          ? Math.max(servedOf(limit), (state[namesOfSlice.modelList] as DataList<Light>).length)
          : 0,
        isRefresh: isShown && (state[namesOfSlice.modelInitAt] as Date).getTime() > 0,
        clearsSelection: !isQueryEqual(asked.queryArgs, shown.queryArgs),
        countsRows: !isUncounted || !next.insight,
        patch,
      });
      const last = filledPage();
      if (!last || last >= next.page || !isSameWindow(next, windowsOf(this).shown)) return;
      const countsRows = !next.insight;
      await loadWindow(this, { ...next, page: last }, fetchPolicy, { clearsSelection: false, countsRows, patch });
    },
  };
};

/** How often the next rows of a live list are asked for while rows above them go on leaving. */
const mostRounds = 4;

export const slicePageActionsOf = (list: SliceListContext) => {
  const { slice, requests, told, namesOfSlice, fetchList, queryArgsIn, windowsOf } = list;
  const rounds = slice.live ? mostRounds : 2;
  /** Lets go what the first page kept for the next rows, which do not come. */
  const endPage = (self: SetGet) => {
    if (!requests.isOverfull) return;
    requests.isOverfull = false;
    const state = self.get() as { [key: string]: any };
    if (state[namesOfSlice.isCumulativeOfModel]) return;
    const { values } = state[namesOfSlice.modelList] as DataList<Light>;
    self.set({ [namesOfSlice.modelList]: new DataList(values.slice(0, state[namesOfSlice.limitOfModel])) });
  };
  return {
    [namesOfSlice.selectModel]: function (
      this: SetGet,
      model: Light | Light[],
      { refresh, remove }: { refresh?: boolean; remove?: boolean } = {},
    ) {
      const models = Array.isArray(model) ? model : [model];
      const currentState = this.get() as { [key: string]: any };
      const modelSelection = currentState[namesOfSlice.modelSelection] as DataList<Light>;
      if (refresh) this.set({ [namesOfSlice.modelSelection]: new DataList(models) });
      else if (remove) {
        const newModelSelection = new DataList(modelSelection);
        models.map((model) => newModelSelection.delete(model.id));
        this.set({ [namesOfSlice.modelSelection]: newModelSelection });
      } else {
        this.set({ [namesOfSlice.modelSelection]: new DataList([...modelSelection.values, ...models]) });
      }
    },
    [namesOfSlice.setPageOfModel]: async function (this: SetGet, page: number, options?: FetchPolicy) {
      await moveSlice(list, this, "page", page, options);
    },
    // Offsets by the rows on screen, not a page, so a live insert cannot shift it. Never raises `ListLoading`
    // (that would drop live events), so concurrent calls may fetch one offset twice; the ticket keeps the newest.
    [namesOfSlice.loadMoreOfModel]: async function (this: SetGet, options?: FetchPolicy) {
      const { state, shown } = windowsOf(this);
      // A refresh in flight owns the spinner; claiming a ticket over it would strand the spinner on.
      if (state[namesOfSlice.modelListLoading] || !state[namesOfSlice.hasMoreOfModel]) return;
      const { queryArgs, page, sort } = shown;
      const limit = shown.limit || 20;
      // Rows not loaded yet may belong before those that fell to the end: they begin after the sure ones, and are as many more.
      const standingIn = (slices: { [key: string]: any }) => {
        const { values } = slices[namesOfSlice.modelList] as DataList<Light>;
        const held = new DataList(told.sureOf(values));
        return { held, take: Math.max(limit, servedOf(limit + values.length - held.length)) };
      };
      let shownNow = standingIn(state);
      if (options?.signal?.aborted) return requests.endSpent(options.signal);
      for (let round = 1; round <= rounds; round += 1) {
        const { ticket, signal, dispose, endsQuietly } = requests.claim(options?.signal);
        const { held, take } = shownNow;
        const asker = askingToken();
        const modelDataList = await fetchList(queryArgs, (page - 1) * limit + held.length, take, sort, {
          ...options,
          signal,
        })
          .catch((error: unknown) => {
            if (requests.isCurrent(ticket)) endPage(this);
            if (endsQuietly()) return null;
            throw error;
          })
          .finally(dispose);
        if (!modelDataList || !requests.isCurrent(ticket) || queryArgsIn(this) !== queryArgs) return;
        if (isOfFormerPerson(asker)) return;
        // Re-read: a live event may have placed a row meanwhile, and `DataList` collapses the shifted duplicate.
        const stateNow = this.get() as { [key: string]: any };
        shownNow = standingIn(stateNow);
        const current = shownNow.held;
        const hasMore = modelDataList.length >= servedOf(take);
        const { rows, isInDoubt } = withNextRows(list, stateNow, { held: current, next: modelDataList, hasMore });
        // A row that left drew the next one up past where the answer may begin.
        const hasLeft = held.values.some(({ id }) => requests.away.has(id) || !current.has(id));
        const isEmptied = hasMore && !!requests.passed.size && rows.length <= current.length;
        if (hasLeft ? round < rounds : round === 1 && (isInDoubt || isEmptied)) continue;
        this.set({
          [namesOfSlice.modelList]: rows,
          [namesOfSlice.isCumulativeOfModel]: true,
          [namesOfSlice.hasMoreOfModel]: hasMore,
        });
        requests.isOverfull = false;
        requests.isCountBehind = true;
        told.loaded(list.shownIn(this));
        return;
      }
    },
    [namesOfSlice.setLimitOfModel]: async function (this: SetGet, limit: number, options?: FetchPolicy) {
      const { asked } = windowsOf(this);
      const page = limit > 0 ? Math.floor(((asked.page - 1) * asked.limit) / limit) + 1 : 1;
      await moveSlice(list, this, "limit", limit, options, page);
    },
  };
};

export const sliceQueryActionsOf = (list: SliceListContext) => {
  const { slice, namesOfSlice, windowsOf } = list;
  return {
    [namesOfSlice.setQueryArgsOfModel]: async function (
      this: SetGet,
      ...args:
        | [...queryArgs: any, options?: FetchPolicy]
        | [setQueryArgs: (...prevQueryArgs: object[]) => object[], options?: FetchPolicy]
    ) {
      const isSetQueryAsFunction = typeof args[0] === "function";
      const options = (isSetQueryAsFunction ? args[1] : args[slice.args.length]) as FetchPolicy | undefined;
      const queryArgs = normalizeQueryArgs(
        isSetQueryAsFunction
          ? (args[0] as (...prevQueryArgs: object[]) => object[])(...windowsOf(this).asked.queryArgs)
          : expandQueryArgs(args, slice.args),
        slice.args,
      ) as object[];
      await moveSlice(list, this, "queryArgs", queryArgs, options);
    },
    [namesOfSlice.setSortOfModel]: async function (this: SetGet, sort: Sort, options?: FetchPolicy) {
      await moveSlice(list, this, "sort", sort, options);
    },
  };
};
