"use client";
import type { PageActivity } from "akanjs/client";
import { isQueryEqual, lowerlize } from "akanjs/common";
import type { ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type OwedRead, owedRead } from "../../store/owedRead";
import { sliceNamesOf } from "../sliceNamesOf";

type SliceNames = ReturnType<typeof sliceNamesOf>["namesOfSlice"];

interface SliceView {
  queryArgs: object[];
  page: number;
  limit: number;
  sort: string;
  insight: boolean;
}

interface SliceHolder {
  epoch: number;
  pageKey: string | undefined;
  queryArgs: object[];
  restoring: string | null;
}

//? Closures, as a page drawn by the next release brings a second copy of this module, and no copy can read the
//? `#private` fields of another's instance.
interface ShownList {
  holds: (epoch: number) => boolean;
  reclaim: () => void;
}

interface ClaimRegistry {
  epoch: number;
  holders: Map<string, SliceHolder>;
  lists?: Map<string, Set<ShownList>>;
  /** Where the copies of an older release keep their instances, which only they can read. */
  shown: Map<string, Set<object>>;
}

declare global {
  var __AKAN_SLICE_CLAIMS__: ClaimRegistry | undefined;
}

//* A slice has one list for all its `Load.Units`, so each reloads the view it showed when it regains the slice.
export class SliceClaim {
  static readonly #registry = SliceClaim.#internRegistry();

  //? On globalThis: two client bundles can each carry their own copy of this module.
  static #internRegistry() {
    globalThis.__AKAN_SLICE_CLAIMS__ ??= { epoch: 0, holders: new Map(), shown: new Map() };
    return globalThis.__AKAN_SLICE_CLAIMS__;
  }

  #epoch = 0;
  #shown: SliceView | null = null;
  #seen = "";
  #hidden: boolean = false;
  #activity: PageActivity = "current";
  #owed: OwedRead | null = null;

  readonly sliceName: string;
  readonly names: SliceNames;

  constructor(
    init: Pick<ServerInit<string, unknown>, "refName" | "sliceName">,
    readonly pageKey: string | undefined,
  ) {
    this.sliceName = init.sliceName;
    this.names = sliceNamesOf(lowerlize(init.refName), init.sliceName).namesOfSlice;
  }

  seeded(queryArgs: object[]) {
    this.#hold(queryArgs);
  }

  show() {
    const lists = SliceClaim.#listsOf(this.sliceName);
    const list: ShownList = {
      holds: (epoch) => this.#epoch === epoch,
      reclaim: () => {
        if (this.#activity === "current") this.#takeBack(true);
      },
    };
    lists.add(list);
    return () => {
      this.#hidden = true;
      this.#owed?.stop();
      lists.delete(list);
      //? A tick later, as StrictMode or a remount lets go and shows again within one commit.
      queueMicrotask(() => SliceClaim.#settle(this.sliceName));
    };
  }

  sync(activity: PageActivity) {
    const view = this.#viewOfStore();
    const signature = SliceClaim.#signatureOf(view);
    const changed = signature !== this.#seen;
    const activated = activity === "current" && (this.#hidden || this.#activity !== "current");
    this.#seen = signature;
    this.#hidden = false;
    this.#activity = activity;
    if (!this.#shown) {
      this.#hold(view.queryArgs);
      this.#shown = view;
      return;
    }
    if (activated) {
      this.#takeBack(false);
      return;
    }
    const holder = this.#holder();
    if (!holder || holder.epoch !== this.#epoch || !changed || activity !== "current") return;
    this.#shown = view;
    holder.queryArgs = view.queryArgs;
  }

  static #settle(sliceName: string) {
    const holder = SliceClaim.#registry.holders.get(sliceName);
    const lists = [...SliceClaim.#listsOf(sliceName)];
    if (!holder || lists.some((list) => list.holds(holder.epoch))) return;
    for (const list of lists) list.reclaim();
  }

  static #listsOf(sliceName: string) {
    const registry = SliceClaim.#registry;
    registry.lists ??= new Map();
    const lists = registry.lists.get(sliceName) ?? new Set<ShownList>();
    registry.lists.set(sliceName, lists);
    return lists;
  }

  #takeBack(orphaned: boolean) {
    const shown = this.#shown;
    const holder = this.#holder();
    if (!shown || !holder) return;
    if (holder.epoch !== this.#epoch) {
      // While it stays, the list of this page that seeded the slice last keeps it.
      if (!orphaned && holder.pageKey === this.pageKey) {
        this.#epoch = holder.epoch;
        return;
      }
      this.#hold(shown.queryArgs);
    }
    this.#restore(shown);
  }

  #restore(view: SliceView) {
    const holder = this.#holder();
    const target = SliceClaim.#signatureOf(view);
    const inPlace = SliceClaim.#signatureOf(this.#viewOfStore());
    if (!holder || target === holder.restoring || target === inPlace) return;
    const { queryArgs, page, limit, sort, insight } = view;
    const storeDo = st.do as unknown as { [key: string]: (form: object) => Promise<void> };
    st.set({ [this.names.isCumulativeOfModel]: false });
    const form = { invalidate: true, untilAnswered: true, queryArgs, page, limit, sort, insight };
    const read = async () => {
      holder.restoring = target;
      try {
        await storeDo[this.names.refreshModel](form);
      } finally {
        if (holder.restoring === target) holder.restoring = null;
      }
    };
    const isOwed = () =>
      this.#holder() === holder &&
      this.#activity === "current" &&
      SliceClaim.#signatureOf(this.#viewOfStore()) === inPlace &&
      !(st.get() as unknown as Record<string, unknown>)[this.names.modelListLoading];
    this.#owed?.stop();
    this.#owed = owedRead(this.names.modelList, read, isOwed);
    void this.#owed.run();
  }

  #hold(queryArgs: object[]) {
    const holder = this.#holder();
    if (!holder || holder.pageKey !== this.pageKey || !isQueryEqual(holder.queryArgs, queryArgs))
      this.#claim(queryArgs);
    else this.#epoch = holder.epoch;
  }

  #claim(queryArgs: object[]) {
    SliceClaim.#registry.epoch += 1;
    this.#epoch = SliceClaim.#registry.epoch;
    SliceClaim.#registry.holders.set(this.sliceName, {
      epoch: this.#epoch,
      pageKey: this.pageKey,
      queryArgs,
      restoring: null,
    });
  }

  #holder() {
    return SliceClaim.#registry.holders.get(this.sliceName) ?? null;
  }

  #viewOfStore() {
    const state = st.get() as unknown as { [key: string]: unknown };
    return {
      queryArgs: state[this.names.queryArgsOfModel] as object[],
      page: state[this.names.pageOfModel] as number,
      limit: state[this.names.limitOfModel] as number,
      sort: state[this.names.sortOfModel] as string,
      insight: state[this.names.hasInsightOfModel] as boolean,
    };
  }

  static #signatureOf({ queryArgs, page, limit, sort }: SliceView) {
    return JSON.stringify([queryArgs, page, limit, sort]);
  }
}
