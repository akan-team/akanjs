"use client";
import { DataList } from "akanjs/base";
import { type PageActivity, router } from "akanjs/client";
import { isQueryEqual, lowerlize } from "akanjs/common";
import type { ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { hasPassedOn } from "../../client/pagePeople";
import { askingPeople } from "../../client/sessionIdentity";
import { havePeopleMoved } from "../../common/signedInPeople";
import { type OwedRead, owedRead } from "../../store/owedRead";
import { RowChanges } from "../../store/rowChanges";
import { accountOfNow } from "../../webkit/askerOfNow";
import { modelStateNow, namedStore } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import {
  drawnOf,
  isOfAnother,
  isUnread,
  type KeptWindow,
  keptWindowOf,
  latestOf,
  signatureOf,
  type SliceView,
  type SliceWindow,
  storePatchOf,
  unreadOf,
  viewOfStore,
  windowOfStore,
} from "./sliceWindow";

//? What an older release's copy of this module wrote has the first four only.
interface SliceHolder {
  epoch: number;
  pageKey: string | undefined;
  queryArgs: object[];
  restoring: string | null;
  /** What the slice showed as a list of another page took it. */
  kept?: KeptWindow;
  /** The list of the same page that took the slice after it. */
  next?: SliceHolder;
  /** What the page still in front showed, for a page on its way in. */
  over?: KeptWindow;
  /** Whom the rows in the slice were read for; nobody's once somebody else signed in over them. */
  asker?: string;
  /** The arguments, page, limit and sort that a route gave last to each list of the page. */
  routed?: unknown[][];
  /** What it had as another list took the slice, for the ticks on it. */
  left?: Pick<KeptWindow, "list" | "chosen" | "isCumulative" | "mark">;
  /** `signedInPeople` of those the rows were seeded for. */
  people?: string | null;
}

//? Closures, as a page drawn by the next release brings a second copy of this module, and no copy can read the
//? `#private` fields of another's instance.
interface ShownList {
  holds: (epoch: number) => boolean;
  reclaim: () => void;
  redraw?: () => void;
  routedOn?: (pageKey: string | undefined) => unknown[] | null;
  epoch?: () => number;
}

interface ClaimRegistry {
  epoch: number;
  holders: Map<string, SliceHolder>;
  /** With the instances of an older release's copies, which only they can read; they stop at one of these. */
  shown: Map<string, Set<ShownList | object>>;
}

/** The one read owed to rows that a page put back in the slice. */
interface PutBack {
  /** Whether the page had been left: one that was in front all along keeps its rows, whoever signs in. */
  wasLeft: boolean;
  /** Whether its live room is to open once it is read; the room of the same arguments stays open. */
  awaitsRoom: boolean;
  /** Whether another person has taken the place of the one they are of: they go where the read is refused. */
  isFormers: boolean;
  isAsking: boolean;
  asks: number;
  /** Whether its failure is told: not at once after another account, as its page is mostly on its way out then. */
  isTold: boolean;
  failure: unknown;
}

/** How long nothing is said of a list that stays unread, from another account on: its page is mostly on its way out. */
const quietMs = 1_000;
/** How much longer it waits for a move that has begun: one may be held by a guard that asks a person. */
const movingMs = 4_000;
/** A move is made as its slide begins, and the page left is seen until that ends. */
const slideMs = 400;

declare global {
  var __AKAN_SLICE_CLAIMS__: ClaimRegistry | undefined;
}

const putBacks = new WeakMap<object, PutBack>();
/** Of a list put back in the slice and not read since. */
export const putBackOf = (list: object): Readonly<PutBack> | undefined => putBacks.get(list);

const isBehind = (activity: PageActivity) => activity === "prev" || activity === "hidden";

/** The last holder of the page, which is the one that kept its window. */
const lastOf = (own: SliceHolder): SliceHolder => {
  let last = own;
  while (last.next) last = last.next;
  if (last !== own) own.next = last;
  return last;
};

/** Whether the slice shows the list of `kept`, read for who is signed in and no sooner. */
const stands = (slice: SliceClaim["slice"], kept: KeptWindow, holder: SliceHolder) => {
  const shown = windowOfStore(slice);
  return !isOfAnother(holder) && signatureOf(kept) === signatureOf(shown) && shown.initAt >= kept.initAt;
};

/** Tells of another account alone: a new nickname, or a token refreshed, is the same person. */
const followAccount = (onChange: (isAnotherPerson: boolean) => void) => {
  let account = accountOfNow();
  let people = askingPeople();
  const onAuth = () => {
    if (account === accountOfNow()) return;
    account = accountOfNow();
    const present = askingPeople();
    const isAnotherPerson = havePeopleMoved(people, present);
    //? The rows stay as somebody signs out, until the page is left or somebody else signs in.
    people = present || people;
    onChange(isAnotherPerson);
  };
  window.addEventListener("akan:auth", onAuth);
  return () => window.removeEventListener("akan:auth", onAuth);
};

//* A slice has one list for all its `Load.Units`, so each keeps the window it showed and puts it back when it regains
//* the slice.
export class SliceClaim {
  static readonly #registry = SliceClaim.#internRegistry();
  static #accountMovedAt = Number.NEGATIVE_INFINITY;
  //? A token refreshed is told of in the same way, and costs no more than a refusal told a second late.
  static readonly #noteAccountMove = () => {
    SliceClaim.#accountMovedAt = performance.now();
  };

  //? On globalThis: two client bundles can each carry their own copy of this module.
  static #internRegistry() {
    globalThis.__AKAN_SLICE_CLAIMS__ ??= { epoch: 0, holders: new Map(), shown: new Map() };
    return globalThis.__AKAN_SLICE_CLAIMS__;
  }

  #own: SliceHolder | null = null;
  #shown: SliceView | null = null;
  #routed: unknown[] | null = null;
  #seen = "";
  #hidden: boolean = false;
  /** Whether it is in front again and lets the list that had the slice last take it back first. */
  #isGivingWay: boolean = false;
  #activity: PageActivity = "current";
  #owed: OwedRead | null = null;

  readonly slice: Pick<ServerInit<string, unknown>, "refName" | "sliceName">;
  readonly sliceName: string;
  readonly names: ReturnType<typeof sliceNamesOf>["namesOfSlice"];

  constructor(
    init: Pick<ServerInit<string, unknown>, "refName" | "sliceName">,
    readonly pageKey: string | undefined,
  ) {
    this.slice = init;
    this.sliceName = init.sliceName;
    this.names = sliceNamesOf(lowerlize(init.refName), init.sliceName).namesOfSlice;
    //? Heard for as long as the app runs, once however many lists there are: one on its way in would miss it.
    if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr") window.addEventListener("akan:auth", SliceClaim.#noteAccountMove);
  }

  follow(routed: unknown[]) {
    this.#routed = routed;
    this.#noteRouted();
  }

  #noteRouted() {
    if (!this.#own || !this.#routed) return;
    this.#own.routed = [this.#routed, ...SliceClaim.#routedOn(this.sliceName, this.pageKey)];
  }

  /** The rows of `list` that are ticked in the one it follows here; none under another list or page. */
  ticksIn(list: SliceWindow["list"]): SliceWindow["chosen"] {
    if (!this.holds) return undefined;
    const ticked: SliceWindow["list"] = modelStateNow(this.names, "modelSelection");
    return new DataList(list.filter(({ id }) => ticked.has(id)));
  }

  /** Before the store is written: what it shows until then is another page's to keep. */
  seeded(view: SliceView, activity: PageActivity = "current", people: string | null = null) {
    this.#hold(view.queryArgs, activity, view);
    this.#shown = view;
    this.#ask();
    if (this.#own) this.#own.people = people;
  }

  /** Whom the page before read the rows in the slice for. */
  get readFor(): string | null {
    return this.#holder()?.people ?? null;
  }

  /** Whether a page behind leaves the slice to the one in front. It draws `window` until it is in front itself. */
  waits(window: KeptWindow, activity: PageActivity): boolean {
    if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return false;
    const holder = this.#holder();
    if (!isBehind(activity) || !holder || holder.pageKey === this.pageKey) return false;
    if (!SliceClaim.#isHeld(this.sliceName, holder)) return false;
    this.#own = { epoch: 0, pageKey: this.pageKey, queryArgs: window.queryArgs, restoring: null, kept: window };
    this.#shown = window;
    return true;
  }

  get holds() {
    return this.#own !== null && this.#own === this.#holder();
  }

  /** Whether the slice holds another page's list, which is what its actions would reach. */
  get isElsewhere() {
    const holder = this.#holder();
    if (!holder || holder.pageKey === this.pageKey) return false;
    return isBehind(this.#activity) || !!holder.over;
  }

  /**
   * What this list draws in place of the slice, which holds another page's; `null` where the slice is its own. The page
   * in front, and one that `isLeaving` it, draw on as they stood, whoever signed in over them.
   */
  keptAt(activity: PageActivity, isLeaving: boolean): SliceWindow | null {
    if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return null;
    const [own, holder] = [this.#own, this.#holder()];
    if (!own || !holder) return null;
    const isInFront = activity === "current" && this.#activity === "current" && !this.#hidden;
    if (isInFront) return holder !== own && holder.over ? latestOf(this.slice, holder.over) : null;
    if (holder.pageKey === this.pageKey)
      return isOfAnother(holder) && !isLeaving ? unreadOf(this.slice, windowOfStore(this.slice)) : null;
    const { kept } = lastOf(own);
    if (!kept || stands(this.slice, kept, holder)) return null;
    return isLeaving ? latestOf(this.slice, kept) : drawnOf(this.slice, kept);
  }

  show(redraw?: () => void) {
    const { shown } = SliceClaim.#registry;
    const lists = shown.get(this.sliceName) ?? new Set();
    shown.set(this.sliceName, lists);
    const list: ShownList = {
      holds: (epoch) => this.#own?.epoch === epoch,
      reclaim: () => {
        if (this.#activity === "current") this.#takeBack(true);
      },
      redraw,
      routedOn: (pageKey) => (pageKey === this.pageKey ? this.#routed : null),
      epoch: () => this.#own?.epoch ?? 0,
    };
    lists.add(list);
    const unfollow =
      process.env.AKAN_PUBLIC_RENDER_ENV === "csr"
        ? followAccount((isAnotherPerson) => {
            if (this.#own && isOfAnother(this.#own)) this.#own.asker = "";
            //? Of the lists of one page that hold the slice together, the first reads for all.
            const reader = SliceClaim.#listsOf(this.sliceName).find((shown) => shown.holds(this.#own?.epoch ?? -1));
            if (isBehind(this.#activity)) redraw?.();
            else if (reader === list) this.#letGo(isAnotherPerson);
          })
        : null;
    return () => {
      unfollow?.();
      this.#hidden = true;
      this.#owed?.stop();
      lists.delete(list);
      //? A tick later, as StrictMode or a remount lets go and shows again within one commit.
      queueMicrotask(() => SliceClaim.#settle(this.sliceName));
    };
  }

  sync(activity: PageActivity) {
    const view = viewOfStore(this.slice);
    const signature = signatureOf(view);
    const changed = signature !== this.#seen;
    const activated = activity === "current" && (this.#hidden || this.#activity !== "current");
    this.#seen = signature;
    this.#hidden = false;
    this.#activity = activity;
    if (!this.#shown) {
      const isWaiting =
        process.env.AKAN_PUBLIC_RENDER_ENV === "csr" &&
        isBehind(activity) &&
        this.waits(keptWindowOf(windowOfStore(this.slice)), activity);
      if (!isWaiting) this.#hold(view.queryArgs, activity);
      this.#shown = view;
      return;
    }
    if (activated) {
      this.#isGivingWay = false;
      this.#takeBack(false);
      return;
    }
    const holder = this.#holder();
    if (!holder || holder !== this.#own || !changed || activity !== "current") return;
    this.#shown = view;
    holder.queryArgs = view.queryArgs;
  }

  /** Puts a window in the slice without its rows, which were read for somebody else, and reads them. */
  readAnew(window: SliceWindow) {
    this.#putBack(unreadOf(this.slice, window), window);
  }

  /** Reads once more what is put back and was not read. */
  retry() {
    const putBack = putBacks.get(this.#listNow);
    if (this.#shown && putBack && !putBack.isAsking) this.#read(this.#shown, putBack);
  }

  static #listsOf(sliceName: string) {
    const shown = [...(SliceClaim.#registry.shown.get(sliceName) ?? [])];
    return shown.filter((list): list is ShownList => "holds" in list);
  }

  static #routedOn(sliceName: string, pageKey: string | undefined) {
    const routed = SliceClaim.#listsOf(sliceName).map((list) => list.routedOn?.(pageKey));
    return routed.filter((view) => !!view);
  }

  static #settle(sliceName: string) {
    const holder = SliceClaim.#registry.holders.get(sliceName);
    if (!holder) return;
    const routed = SliceClaim.#routedOn(sliceName, holder.pageKey);
    if (routed.length > 0) holder.routed = routed;
    if (SliceClaim.#isHeld(sliceName, holder)) return;
    // The list that had the slice last is first, and the others of its page leave it to that one.
    const lists = SliceClaim.#listsOf(sliceName).sort((a, b) => (b.epoch?.() ?? 0) - (a.epoch?.() ?? 0));
    for (const list of lists) list.reclaim();
    SliceClaim.#redraw(sliceName);
  }

  static #isHeld(sliceName: string, { epoch }: SliceHolder) {
    return SliceClaim.#listsOf(sliceName).some((list) => list.holds(epoch));
  }

  static #redraw(sliceName: string) {
    for (const list of SliceClaim.#listsOf(sliceName)) list.redraw?.();
  }

  #ask(asker?: string) {
    if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && this.#own && this.pageKey !== undefined)
      this.#own.asker = asker ?? accountOfNow();
  }

  /**
   * Rows put back for the person who was signed in until now go at once, and are read again. So are those in front all
   * along once another person is signed in, which stay until the answer is there.
   */
  #letGo(isAnotherPerson: boolean) {
    if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return;
    if (!this.holds || !this.#shown || !this.#own) return;
    const window: KeptWindow = { ...windowOfStore(this.slice), asker: this.#own.asker };
    const { wasLeft, isFormers } = putBacks.get(window.list) ?? {};
    if (isAnotherPerson) st.set({ [this.names.modelSelection]: new DataList() });
    else if (wasLeft === undefined || !isOfAnother(this.#own)) return;
    if (wasLeft) this.#putBack(unreadOf(this.slice, window), this.#shown);
    else this.#putBack(window, this.#shown, { wasLeft: false, isFormers: isAnotherPerson || !!isFormers });
  }

  #takeBack(orphaned: boolean) {
    const [shown, own, holder] = [this.#shown, this.#own, this.#holder()];
    const hasGivenWay = this.#isGivingWay;
    this.#isGivingWay = false;
    if (!shown || !own || !holder) return;
    if (holder !== own) {
      // While it stays, the list of this page that seeded the slice last keeps it, together with those of its view.
      if (holder.pageKey === this.pageKey && (!orphaned || SliceClaim.#isHeld(this.sliceName, holder))) {
        if (signatureOf(shown) === (holder.restoring ?? signatureOf(viewOfStore(this.slice)))) this.#own = holder;
        return;
      }
      const last = lastOf(own);
      if (last !== own && !orphaned && !hasGivenWay) {
        this.#isGivingWay = true;
        queueMicrotask(() => {
          if (this.#activity === "current" && !this.#hidden) this.#takeBack(false);
        });
        return;
      }
      const wasLeft = !orphaned || hasGivenWay;
      const { kept } = last;
      const isTaken = this.#hold(shown.queryArgs, "current");
      if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && isTaken && kept && !stands(this.slice, kept, holder)) {
        this.#putBack(wasLeft ? drawnOf(this.slice, kept) : latestOf(this.slice, kept), shown, { wasLeft });
        return;
      }
    } else if (this.#arrive(own)) {
      this.readAnew(windowOfStore(this.slice));
      return;
    }
    if (this.#hasMovedUp(shown)) this.#shown = viewOfStore(this.slice);
    if (signatureOf(this.#shown ?? shown) === signatureOf(viewOfStore(this.slice))) this.retry();
    else this.#restore(shown, own);
  }

  /** Whether the page it showed is past the end by now, and the slice shows another of the same list. */
  #hasMovedUp(shown: SliceView) {
    const now = viewOfStore(this.slice);
    const isSameList = signatureOf({ ...shown, page: now.page }) === signatureOf(now);
    return isSameList && shown.page > modelStateNow(this.names, "lastPageOfModel");
  }

  /** Whether somebody else is signed in than its rows were read for. */
  #arrive(own: SliceHolder) {
    if (own.over) {
      own.over = undefined;
      SliceClaim.#redraw(this.sliceName);
    }
    return isOfAnother(own);
  }

  #putBack(
    window: KeptWindow,
    view: SliceView,
    { wasLeft = true, isFormers = false }: Partial<Pick<PutBack, "wasLeft" | "isFormers">> = {},
  ) {
    const awaitsRoom = !isQueryEqual(viewOfStore(this.slice).queryArgs, window.queryArgs);
    const flags = { isAsking: false, asks: 0, isTold: false };
    const putBack: PutBack = { wasLeft, awaitsRoom, isFormers, ...flags, failure: null };
    putBacks.set(window.list, putBack);
    this.#ask(isUnread(window.list) ? undefined : window.asker);
    st.set(storePatchOf(this.slice, window));
    this.#read(view, putBack);
  }

  /** The rows of a list this page has none of any more. */
  #restore(view: SliceView, own: SliceHolder) {
    if (signatureOf(view) === this.#holder()?.restoring) return;
    const isOther = !isQueryEqual(viewOfStore(this.slice).queryArgs, view.queryArgs);
    st.set({ [this.names.isCumulativeOfModel]: false });
    const isFormers = isOfAnother(own) && hasPassedOn(own.people ?? null, askingPeople());
    if (isOther || isFormers) st.set({ [this.names.modelSelection]: new DataList() });
    this.#read(view, null, isOther && !isFormers ? own.left : undefined);
  }

  /** Ticks again what was ticked, but for a row that was removed or is gone from the page it was on. */
  #tickAgain({ list, chosen = new DataList(), isCumulative, mark = 0 }: NonNullable<SliceHolder["left"]>) {
    const listNow: SliceWindow["list"] = modelStateNow(this.names, "modelList");
    const ticked = RowChanges.patched(this.slice.refName, chosen, mark);
    const still = ticked.filter(({ id }) => isCumulative || !list.has(id) || listNow.has(id));
    st.set({ [this.names.modelSelection]: new DataList(still.map((row) => listNow.get(row.id) ?? row)) });
  }

  #read(view: SliceView, putBack: PutBack | null, left?: SliceHolder["left"]) {
    const holder = this.#holder();
    if (!holder) return;
    const target = signatureOf(view);
    const inPlace = signatureOf(viewOfStore(this.slice));
    const initAt = modelStateNow(this.names, "modelInitAt");
    const { queryArgs, page, limit, sort, insight } = view;
    //? What is put back may have emptied since, and a refresh that names its page stays on it.
    const pageForm = target === inPlace ? {} : { page };
    const form = { invalidate: true, untilAnswered: true, queryArgs, ...pageForm, limit, sort, insight };
    const read = async () => {
      holder.restoring = target;
      if (putBack) Object.assign(putBack, { isAsking: true, asks: putBack.asks + 1, isTold: false, failure: null });
      const asker = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? accountOfNow() : undefined;
      try {
        await namedStore.do[this.names.refreshModel](form);
        const isAskers = process.env.AKAN_PUBLIC_RENDER_ENV !== "csr" || asker === accountOfNow();
        if (left && this.#holder() === holder && isAskers) this.#tickAgain(left);
        if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && this.#own === holder && isAskers) {
          const hasLanded = modelStateNow(this.names, "modelInitAt") !== initAt && !putBackOf(this.#listNow);
          if (hasLanded && this.holds) {
            this.#ask();
            holder.people = askingPeople();
          }
        }
      } catch (error) {
        if (putBack) putBack.failure = error;
        throw error;
      } finally {
        if (holder.restoring === target) holder.restoring = null;
        if (putBack) {
          const isRefused = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && putBack.isFormers && !!putBack.failure;
          if (isRefused && this.holds && !this.#hidden) this.readAnew(windowOfStore(this.slice));
          this.#answered(putBack);
        }
      }
    };
    const isOwed = () =>
      this.#holder() === holder &&
      this.#activity === "current" &&
      signatureOf(viewOfStore(this.slice)) === inPlace &&
      (!putBack || modelStateNow(this.names, "modelInitAt") === initAt) &&
      !modelStateNow(this.names, "modelListLoading");
    this.#owed?.stop();
    this.#owed = owedRead(this.names.modelList, read, isOwed);
    void this.#owed.run();
  }

  #answered(putBack: PutBack) {
    const { asks } = putBack;
    const tell = () => {
      //? It may be asked once more meanwhile, as the line returns.
      if (putBack.asks !== asks) return;
      Object.assign(putBack, { isTold: true, awaitsRoom: false });
      SliceClaim.#redraw(this.sliceName);
    };
    putBack.isAsking = false;
    const leftMs = SliceClaim.#accountMovedAt + quietMs - performance.now();
    if (leftMs <= 0) return tell();
    const slidOut = () => setTimeout(tell, slideMs);
    setTimeout(() => {
      const held = new Promise((resolve) => setTimeout(resolve, movingMs));
      void Promise.race([router.navigation(), held]).then(slidOut, slidOut);
    }, leftMs);
  }

  /**
   * Whether the slice is taken anew: a list of the same page may hold it with the same arguments. One that is `seeded`
   * with another page or sort of them takes it, or the list it is drawn over would follow it there.
   */
  #hold(queryArgs: object[], activity: PageActivity, seeded?: SliceView): boolean {
    const holder = this.#holder();
    const isOfPage = holder?.pageKey === this.pageKey && isQueryEqual(holder?.queryArgs, queryArgs);
    const isTaken = isOfPage && (!seeded || signatureOf(seeded) === signatureOf(viewOfStore(this.slice)));
    if (holder && isTaken) this.#own = holder;
    else this.#claim(queryArgs, activity);
    this.#noteRouted();
    return !isTaken;
  }

  #claim(queryArgs: object[], activity: PageActivity) {
    const before = this.#holder();
    SliceClaim.#registry.epoch += 1;
    const own: SliceHolder = {
      epoch: SliceClaim.#registry.epoch,
      pageKey: this.pageKey,
      queryArgs,
      restoring: null,
      asker: before?.asker,
      people: before?.people,
    };
    const window = windowOfStore(this.slice);
    if (before) before.left = { ...window, mark: RowChanges.mark() };
    const isOwnPage = before?.pageKey === this.pageKey;
    const former = isOwnPage ? before : this.#own;
    if (former && this.pageKey !== undefined) former.next = own;
    if (before && isOwnPage) own.over = before.over;
    else if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && before) {
      if (isQueryEqual(before.queryArgs, window.queryArgs)) before.kept = keptWindowOf(window, before.asker);
      if (activity === "pending") own.over = before.kept;
    }
    this.#own = own;
    if (own.asker === undefined) this.#ask();
    SliceClaim.#registry.holders.set(this.sliceName, own);
  }

  get #listNow(): object {
    return modelStateNow(this.names, "modelList");
  }

  #holder() {
    return SliceClaim.#registry.holders.get(this.sliceName) ?? null;
  }
}
