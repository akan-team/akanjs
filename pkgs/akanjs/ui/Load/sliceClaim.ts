"use client";
import { type PageActivity, router } from "akanjs/client";
import { isQueryEqual, lowerlize } from "akanjs/common";
import type { ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type OwedRead, owedRead } from "../../store/owedRead";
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
}

//? Closures, as a page drawn by the next release brings a second copy of this module, and no copy can read the
//? `#private` fields of another's instance.
interface ShownList {
  holds: (epoch: number) => boolean;
  reclaim: () => void;
  redraw?: () => void;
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
  isAsking: boolean;
  asks: number;
  failure: unknown;
}

/** How long nothing is said of a list that stays unread, from another account on: its page is mostly on its way out. */
const quietMs = 1_000;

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
const followAccount = (onChange: () => void) => {
  let account = accountOfNow();
  const onAuth = () => {
    if (account === accountOfNow()) return;
    account = accountOfNow();
    onChange();
  };
  window.addEventListener("akan:auth", onAuth);
  return () => window.removeEventListener("akan:auth", onAuth);
};

//* A slice has one list for all its `Load.Units`, so each keeps the window it showed and puts it back when it regains
//* the slice.
export class SliceClaim {
  static readonly #registry = SliceClaim.#internRegistry();
  static #accountMovedAt = Number.NEGATIVE_INFINITY;
  static #isFollowing = false;

  //? For as long as the app runs: a list on its way in as its person signs out would not hear of it.
  static #followMoves() {
    if (SliceClaim.#isFollowing) return;
    SliceClaim.#isFollowing = true;
    //? A token refreshed is told of in the same way, and costs no more than a refusal told a second late.
    window.addEventListener("akan:auth", () => {
      SliceClaim.#accountMovedAt = performance.now();
    });
  }

  //? On globalThis: two client bundles can each carry their own copy of this module.
  static #internRegistry() {
    globalThis.__AKAN_SLICE_CLAIMS__ ??= { epoch: 0, holders: new Map(), shown: new Map() };
    return globalThis.__AKAN_SLICE_CLAIMS__;
  }

  #own: SliceHolder | null = null;
  #shown: SliceView | null = null;
  #seen = "";
  #hidden: boolean = false;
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
    if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr") SliceClaim.#followMoves();
  }

  /** Before the store is written: what it shows until then is another page's to keep. */
  seeded(queryArgs: object[], activity: PageActivity = "current", view?: SliceView) {
    this.#hold(queryArgs, activity);
    //? A page its route keeps is opened at another address while it is hidden, and in front again puts back what it shows.
    if (this.#shown && view) this.#shown = view;
    this.#ask();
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
    };
    lists.add(list);
    const unfollow =
      process.env.AKAN_PUBLIC_RENDER_ENV === "csr"
        ? followAccount(() => {
            if (this.#own && isOfAnother(this.#own)) this.#own.asker = "";
            if (isBehind(this.#activity)) redraw?.();
            else this.#letGo();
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

  static #settle(sliceName: string) {
    const holder = SliceClaim.#registry.holders.get(sliceName);
    if (!holder || SliceClaim.#isHeld(sliceName, holder)) return;
    for (const list of SliceClaim.#listsOf(sliceName)) list.reclaim();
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

  /** Rows put back for the person who was signed in until now go at once, and are read again. */
  #letGo() {
    if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") return;
    if (!this.holds || !this.#shown || !this.#own || !isOfAnother(this.#own)) return;
    const window: KeptWindow = { ...windowOfStore(this.slice), asker: this.#own.asker };
    const { wasLeft } = putBacks.get(window.list) ?? {};
    if (wasLeft !== undefined) this.#putBack(wasLeft ? unreadOf(this.slice, window) : window, this.#shown, wasLeft);
  }

  #takeBack(orphaned: boolean) {
    const [shown, own, holder] = [this.#shown, this.#own, this.#holder()];
    if (!shown || !own || !holder) return;
    if (holder !== own) {
      // While it stays, the list of this page that seeded the slice last keeps it.
      if (!orphaned && holder.pageKey === this.pageKey) {
        this.#own = holder;
        return;
      }
      const last = lastOf(own);
      if (orphaned && last !== own && SliceClaim.#isHeld(this.sliceName, last)) return;
      const { kept } = last;
      const isTaken = this.#hold(shown.queryArgs, "current");
      if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && isTaken && kept && !stands(this.slice, kept, holder)) {
        this.#putBack(orphaned ? latestOf(this.slice, kept) : drawnOf(this.slice, kept), shown, !orphaned);
        return;
      }
    } else if (this.#arrive(own)) {
      this.readAnew(windowOfStore(this.slice));
      return;
    }
    if (signatureOf(shown) === signatureOf(viewOfStore(this.slice))) this.retry();
    else this.#restore(shown);
  }

  /** Whether somebody else is signed in than its rows were read for. */
  #arrive(own: SliceHolder) {
    if (own.over) {
      own.over = undefined;
      SliceClaim.#redraw(this.sliceName);
    }
    return isOfAnother(own);
  }

  #putBack(window: KeptWindow, view: SliceView, wasLeft = true) {
    const awaitsRoom = !isQueryEqual(viewOfStore(this.slice).queryArgs, window.queryArgs);
    const putBack: PutBack = { wasLeft, awaitsRoom, isAsking: false, asks: 0, failure: null };
    putBacks.set(window.list, putBack);
    this.#ask(isUnread(window.list) ? undefined : window.asker);
    //? The answer to a read of the other page is dropped where the arguments are another array.
    st.set(storePatchOf(this.names, { ...window, queryArgs: [...window.queryArgs] }));
    this.#read(view, putBack);
  }

  /** The rows of a list this page has none of any more. */
  #restore(view: SliceView) {
    if (signatureOf(view) === this.#holder()?.restoring) return;
    st.set({ [this.names.isCumulativeOfModel]: false });
    this.#read(view, null);
  }

  #read(view: SliceView, putBack: PutBack | null) {
    const holder = this.#holder();
    if (!holder) return;
    const target = signatureOf(view);
    const inPlace = signatureOf(viewOfStore(this.slice));
    const initAt = modelStateNow(this.names, "modelInitAt");
    const { queryArgs, page, limit, sort, insight } = view;
    const form = { invalidate: true, untilAnswered: true, queryArgs, page, limit, sort, insight };
    const read = async () => {
      holder.restoring = target;
      if (putBack) Object.assign(putBack, { isAsking: true, asks: putBack.asks + 1, failure: null });
      const asker = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? accountOfNow() : undefined;
      try {
        await namedStore.do[this.names.refreshModel](form);
        if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && this.#own === holder && asker === accountOfNow()) {
          const hasLanded = modelStateNow(this.names, "modelInitAt") !== initAt && !putBackOf(this.#listNow);
          if (hasLanded && this.holds) this.#ask();
        }
      } catch (error) {
        if (putBack) putBack.failure = error;
        throw error;
      } finally {
        if (holder.restoring === target) holder.restoring = null;
        if (putBack) this.#answered(putBack);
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
      Object.assign(putBack, { isAsking: false, awaitsRoom: false });
      SliceClaim.#redraw(this.sliceName);
    };
    const leftMs = SliceClaim.#accountMovedAt + quietMs - performance.now();
    const isQuiet = leftMs > 0 && putBackOf(this.#listNow) === putBack;
    if (isQuiet) setTimeout(() => void router.navigation().then(tell, tell), leftMs);
    else tell();
  }

  /** Whether the slice is taken anew: a list of the same page may hold it with the same arguments. */
  #hold(queryArgs: object[], activity: PageActivity): boolean {
    const holder = this.#holder();
    const isTaken = holder?.pageKey === this.pageKey && isQueryEqual(holder?.queryArgs, queryArgs);
    if (holder && isTaken) this.#own = holder;
    else this.#claim(queryArgs, activity);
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
    };
    const isOwnPage = before?.pageKey === this.pageKey;
    const former = isOwnPage ? before : this.#own;
    if (former && this.pageKey !== undefined) former.next = own;
    if (before && isOwnPage) own.over = before.over;
    else if (process.env.AKAN_PUBLIC_RENDER_ENV === "csr" && before) {
      const window = windowOfStore(this.slice);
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
