import { DataList } from "akanjs/base";
import { type DynamicRecord, modelNames, sliceNames } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import { LiveReads } from "../../fetch/client/liveReads";
import type { LivePlan, PlanAct, PlanArg, PlanList, PlanModel, PlanRow, PlanSlice } from "./livePlan.fixture";
import { planModules } from "./planApp.fixture";
import { PlanLine } from "./PlanLine.fixture";

const { FetchClient } = await import("akanjs/fetch");
const { store, StoreInstance, StoreRegistry } = await import("akanjs/store");
const { sliceKeysOf } = await import("../../store/sliceKeys");

type Calls = Record<string, (...args: unknown[]) => Promise<unknown>>;
type Fetch = Calls & { instance: InstanceType<typeof FetchClient>; setJwt: (jwt: string | null) => void };
export interface ShownRow extends PlanRow {
  id: string;
}

const tokenOf = (name: string) => {
  const claims = { name, exp: Math.floor(Date.now() / 1000) + 3_600, jti: crypto.randomUUID() };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};

const clientOf = (model: PlanModel, origin: string) => {
  //? One tab has one client, which a second build would be handed.
  FetchClient.resetSharedClient();
  const { constant, signal } = planModules[model];
  return FetchClient.build(
    { [model]: constant },
    { [model]: signal.serializedSignal },
    {
      origin: `${origin}/api`,
    },
  ) as unknown as { sig: Record<string, ClientSignal<PlanModel>>; fetch: Fetch };
};

const plainRow = ({ id, shelf, title, score, owner }: ShownRow): ShownRow => ({
  id,
  shelf,
  title,
  score,
  owner,
});

/** One person's tab: the client, the store and what the components of a page do with them. */
export class PlanPage {
  static #opened = 0;
  readonly line: PlanLine;
  readonly #plan: Pick<LivePlan, "model">;
  readonly #space: string;
  readonly #fetch: Fetch;
  readonly #st: InstanceType<typeof StoreInstance>;
  readonly #watching = new Map<PlanSlice, { signature: string; stop: () => void }>();
  readonly #loaded = new Set<PlanSlice>();
  /** The ids of the rows a plan names, one book for all its pages. */
  readonly #ids: Map<string, string>;
  as: string | null;
  readonly failures: string[] = [];
  /** The lists, by the endpoints of their rows and their count, that lost their last row while others were left. */
  readonly emptied = new Set<string>();
  #commitMs = 1;

  private constructor(line: PlanLine, plan: Pick<LivePlan, "model">, space: string, ids: Map<string, string>) {
    this.line = line;
    this.#plan = plan;
    this.#space = space;
    this.#ids = ids;
    this.as = null;
    const { model } = plan;
    const built = clientOf(model, line.origin);
    this.#fetch = built.fetch;
    class PlanStore extends store(built.sig[model], () => ({})) {}
    StoreRegistry.register(PlanStore as never);
    this.#st = new StoreInstance(StoreRegistry.merge(`plan${PlanPage.#opened++}`, PlanStore as never));
  }

  static async open(plan: LivePlan, idx: number, port: number, space: string, ids: Map<string, string>) {
    const { as, lag, tardy = 0, commit = 1, lists } = plan.pages[idx];
    const page = new PlanPage(await PlanLine.open(port), plan, space, ids);
    Object.assign(page.line, { lagMs: lag, tardyMs: tardy });
    page.#commitMs = commit;
    page.#sign(as);
    page.#fetch.instance.connect();
    for (const list of lists) await page.act({ do: "open", list });
    return page;
  }

  /** Whether the server has answered for every room the page asked for. */
  get isInRooms() {
    return !this.#fetch.instance.ws.awaitsRooms;
  }

  get #do() {
    return this.#st.do as unknown as Calls;
  }

  get #state() {
    return this.#st.get() as DynamicRecord;
  }

  #names(slice: PlanSlice) {
    const keys = sliceKeysOf(this.#plan.model, slice);
    return { ...keys.state, ...keys.action, endpoint: keys.endpoint, sliceName: keys.slice };
  }

  #sign(as: string | null) {
    this.as = as;
    this.#fetch.setJwt(as && tokenOf(as));
  }

  #args(slice: PlanSlice, arg: PlanArg | undefined): unknown[] {
    return slice === "inSpace" || slice === "ofMine" ? [this.#space] : [this.#space, arg ?? null];
  }

  async act(act: PlanAct) {
    const { model } = this.#plan;
    const Model = model.replace(/^./, (letter) => letter.toUpperCase());
    switch (act.do) {
      case "open":
        return await this.#open(act.list);
      case "hide":
        return this.#hide(act.slice);
      case "show":
        return this.#loaded.has(act.slice) ? await this.#show(act.slice) : undefined;
      case "more":
        return await this.#do[this.#names(act.slice).loadMoreOfModel]();
      case "refresh":
        return await this.#do[this.#names(act.slice).refreshModel]({ invalidate: true });
      case "arg":
        return await this.#do[this.#names(act.slice).setQueryArgsOfModel](...this.#args(act.slice, act.arg));
      case "sort":
        return await this.#do[this.#names(act.slice).setSortOfModel](act.sort);
      case "turn":
        return await this.#do[this.#names(act.slice).setPageOfModel](act.to);
      case "limit":
        return await this.#do[this.#names(act.slice).setLimitOfModel](act.limit);
      case "create": {
        return await this.#do[`create${Model}`](
          { ...act.data, space: this.#space },
          {
            ...(act.slice ? { sliceName: this.#names(act.slice).sliceName } : {}),
            onSuccess: ({ id }: { id: string }) => void this.#ids.set(act.row, id),
          },
        );
      }
      case "update":
      case "merge": {
        const id = this.#ids.get(act.row);
        return id ? await this.#do[`${act.do}${Model}`](id, { ...act.data, space: this.#space }) : undefined;
      }
      case "ahead":
        return await this.#setAhead(act.row, { ...act.data, space: this.#space });
      case "remove":
      case "view": {
        const id = this.#ids.get(act.row);
        return id ? await this.#do[`${act.do}${Model}`](id) : undefined;
      }
      case "sign":
        this.#sign(act.as);
        //? As an app does that stays on its page: who signs in reads what the page shows again.
        return await this.#refresh();
      case "lag":
        this.line.lagMs = act.ms;
        return;
      default:
        this.line[act.do]();
    }
  }

  async #setAhead(row: string, data: PlanRow & { space: string }) {
    const { model } = this.#plan;
    const Model = model.replace(/^./, (letter) => letter.toUpperCase());
    const id = this.#ids.get(row);
    if (!id) return;
    const lists = [...this.#watching.keys()].map(
      (slice) => this.#state[this.#names(slice).modelList] as DataList<ShownRow>,
    );
    const held = lists.find((list) => list.has(id))?.get(id);
    const { light } = ConstantRegistry.getDatabase(model);
    if (held) this.#st.do[`set${Model}`](new light().set(held).set(data));
    try {
      return await this.#do[`update${Model}`](id, data);
    } catch (error) {
      await this.#refresh({ untilAnswered: true });
      throw error;
    }
  }

  async #refresh(policy: object = {}) {
    const refresh = (slice: PlanSlice) => this.#do[this.#names(slice).refreshModel]({ invalidate: true, ...policy });
    return await Promise.all([...this.#watching.keys()].map(refresh));
  }

  /** Reads what is on screen once more. */
  async readAgain() {
    await this.#refresh();
  }

  async #open({ slice, arg, sort, limit, page = 1, isServed }: PlanList) {
    const names = this.#names(slice);
    const args = this.#args(slice, arg);
    if (!isServed) {
      await this.#do[names.initModel](...args, { sort, limit, page });
      //? Cut off by a refresh that then failed, it has brought nothing to show.
      if (!(this.#state[names.queryArgsOfModel] as unknown[]).length) return;
    } else {
      const init = (await this.#fetch[names.endpoint.getInit](...args, { sort, limit, page })) as DynamicRecord;
      //? The page before lets go of the list in the commit that shows this one.
      this.#hide(slice);
      this.#hydrate(slice, init);
    }
    this.#loaded.add(slice);
    await this.#show(slice);
  }

  /** As `useUnitsSlice` puts what a server rendered on screen. */
  #hydrate(slice: PlanSlice, init: DynamicRecord) {
    const { model } = this.#plan;
    const { modelObjList, modelObjInsight } = modelNames(model);
    const from = sliceNames(model).state;
    const to = this.#names(slice);
    const cnst = ConstantRegistry.getDatabase(model);
    const rows = new DataList((init[modelObjList] as object[]).map((row) => new cnst.light().set(row) as never));
    LiveReads.seed(init, rows);
    const taken = ["modelInitAt", "pageOfModel", "lastPageOfModel", "limitOfModel", "hasMoreOfModel"] as const;
    this.#st.set({
      ...Object.fromEntries(
        [...taken, "queryArgsOfModel" as const, "sortOfModel" as const].map((key) => [to[key], init[from[key]]]),
      ),
      [to.modelList]: rows,
      [to.modelInitList]: rows,
      [to.modelListLoading]: false,
      [to.modelInsight]: new cnst.insight().set(init[modelObjInsight] as object),
      [to.hasInsightOfModel]: true,
      [to.isCumulativeOfModel]: false,
    });
  }

  async #show(slice: PlanSlice) {
    if (this.#watching.has(slice)) return;
    const names = this.#names(slice);
    const watch = this.#do[names.watchLiveModel];
    const argsNow = () => this.#state[names.queryArgsOfModel] as unknown[];
    const watched = { signature: JSON.stringify(argsNow()), stop: () => undefined as void };
    //? The effect runs after the commit that follows the change of the arguments.
    const follow = () =>
      setTimeout(() => {
        const signature = JSON.stringify(argsNow());
        if (this.#watching.get(slice) !== watched || signature === watched.signature) return;
        watched.signature = signature;
        void watch(null);
        void watch(argsNow());
      }, this.#commitMs);
    const rowsNow = () => (this.#state[names.modelList] as DataList<ShownRow>).length;
    let held = rowsNow();
    watched.stop = this.#st.subscribe(() => {
      const length = rowsNow();
      const { count } = this.#state[names.modelInsight] as { count: number };
      if (held && !length && count > 0)
        for (const endpoint of [names.endpoint.list, names.endpoint.insight]) this.emptied.add(endpoint);
      held = length;
      if (JSON.stringify(argsNow()) !== watched.signature) follow();
    });
    this.#watching.set(slice, watched);
    await watch(argsNow());
    const [staleAt, initAt] = [this.#state[names.modelStaleAt], this.#state[names.modelInitAt]] as Date[];
    if (initAt < staleAt && !this.#state[names.modelListLoading])
      await this.#do[names.refreshModel]({ invalidate: true, untilAnswered: true });
  }

  #hide(slice: PlanSlice) {
    this.#watching.get(slice)?.stop();
    if (this.#watching.delete(slice)) void this.#do[this.#names(slice).watchLiveModel](null);
  }

  leave() {
    for (const slice of [...this.#watching.keys()]) this.#hide(slice);
  }

  async close() {
    this.leave();
    this.#fetch.instance.disconnect();
    await this.line.close();
  }

  /** The document the page has open, by a view, a create or an edit. */
  opened(): ShownRow | null {
    const open = this.#state[this.#plan.model] as ShownRow | null;
    return open && plainRow(open);
  }

  /** The lists on screen, as the store has them. */
  shown() {
    return [...this.#watching.keys()].map((slice) => {
      const names = this.#names(slice);
      const state = this.#state;
      const args = state[names.queryArgsOfModel] as [string, PlanArg?];
      return {
        slice,
        args,
        isPaused: slice === "typed" && args[1] != null,
        isLoading: !!state[names.modelListLoading],
        isCumulative: state[names.isCumulativeOfModel] as boolean,
        hasMore: state[names.hasMoreOfModel] as boolean,
        sort: state[names.sortOfModel] as string,
        limit: state[names.limitOfModel] as number,
        page: state[names.pageOfModel] as number,
        lastPage: state[names.lastPageOfModel] as number,
        rows: [...(state[names.modelList] as Iterable<ShownRow>)].map(plainRow),
        insight: { ...(state[names.modelInsight] as { count: number; doneCount?: number }) },
      };
    });
  }
}

/** Somebody who opens the same lists now, with nothing between them and the server. */
export class PlanReader {
  readonly #model: PlanModel;
  readonly #origin: string;
  readonly #fetches = new Map<string | null, Fetch>();

  constructor(model: PlanModel, origin: string) {
    this.#model = model;
    this.#origin = origin;
  }

  #as(name: string | null) {
    const known = this.#fetches.get(name);
    if (known) return known;
    const { fetch } = clientOf(this.#model, this.#origin);
    if (name) fetch.setJwt(tokenOf(name));
    this.#fetches.set(name, fetch);
    return fetch;
  }

  async read(slice: PlanSlice, args: unknown[], sort: string, as: string | null) {
    const { endpoint } = sliceKeysOf(this.#model, slice);
    const fetch = this.#as(as);
    //? The store drops the last arguments that are not given.
    const asked = slice === "inSpace" || slice === "ofMine" ? args : [args[0], args[1] ?? null];
    const [rows, insight] = await Promise.all([
      fetch[endpoint.list](...asked, 0, 500, sort) as Promise<ShownRow[]>,
      fetch[endpoint.insight](...asked) as Promise<{ count: number; doneCount?: number }>,
    ]);
    return { rows: rows.map(plainRow), insight: { ...insight } };
  }

  async one(id: string) {
    return plainRow((await this.#as(null)[this.#model](id)) as ShownRow);
  }

  async create(data: PlanRow, space: string) {
    const Model = this.#model.replace(/^./, (letter) => letter.toUpperCase());
    return ((await this.#as(null)[`create${Model}`]({ ...data, space })) as { id: string }).id;
  }

  static async rooms(origin: string, space: string) {
    const answer = await globalThis.fetch(`${origin}/api/planTask/planTaskRooms/${space}`);
    return (await answer.json()) as string[];
  }
}
