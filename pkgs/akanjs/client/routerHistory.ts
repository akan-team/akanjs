import { getEnv } from "akanjs/base";
import { CsrLocation, csrLocation } from "./csrLocation";
import type { NavigationAttempt, NavigationGuards } from "./navigationGuards";
import type {} from "./pendingNavigation";

interface RouterHistoryOwner {
  guards: NavigationGuards;
  /** Whether a guard is to be asked about a move back or forward. */
  asks: () => boolean;
  routeShown: (href: string) => string;
  /** A `back` this router made has landed. */
  landedBack: () => void;
}

//? A browser that swallows the undo of a pop must not hold every later move.
const undoWaitMs = 1000;

/** Where the tab stands in its history: the index stamped on each entry, and the pops the router is waiting for. */
export class RouterHistory {
  #idx = 0;
  //? Each client pushes the entry only once the next page is ready, so a write here would stamp the page being left.
  writtenByNavigation = false;
  //? Only what no `PendingNavigation` entry holds yet: a CSR replace begins a timer turn after it is asked.
  askedHref: string | null = null;
  #listensToPopstate = false;
  #backsAwaitingPopstate = 0;
  //? The popstates this router's own `history.go` and an allowed `back` cause, by the entry index each lands on.
  #expectedPops: { idx: number; isAllowed: boolean; onLand?: () => void }[] = [];

  /** The way back to the entry a pop has left, for a guard to think or as it refused, or on again once let through. */
  undoing: Promise<void> | null = null;

  constructor(private readonly owner: RouterHistoryOwner) {}

  get idx() {
    return this.#idx;
  }

  /** The address of the page on screen, which the browser has left for a moment while it undoes a pop or makes it again. */
  get shownHref() {
    return this.undoing ? csrLocation.entry().href : csrLocation.href;
  }

  awaitBack() {
    this.#backsAwaitingPopstate += 1;
  }

  ensureState() {
    if (getEnv().side === "server") return;
    const history = globalThis.window?.history;
    if (!history?.replaceState) return;
    const state = (csrLocation.state ?? {}) as Record<string, unknown>;
    const akanState = (state.__akanRouter ?? {}) as { idx?: number };
    this.#idx = Number.isInteger(akanState.idx) ? (akanState.idx as number) : this.#idx;
    csrLocation.replace({ ...state, __akanRouter: { ...akanState, idx: this.#idx } });
    if (this.#listensToPopstate || !globalThis.window.addEventListener) return;
    this.#listensToPopstate = true;
    //? Expected where history moves: a shell's back that moves nothing must leave none for a later browser back. Kept
    //? with no guard too, since the page it returns to may add one before the pop arrives.
    csrLocation.onBack((idx) => {
      this.#expectedPops.push({ idx, isAllowed: true });
    });
    csrLocation.onPop((event) => this.#onPopstate(event));
    globalThis.window.addEventListener("hashchange", () => csrLocation.observe());
  }

  remember(kind: "push" | "replace") {
    if (getEnv().side === "server" || this.writtenByNavigation) return;
    const history = globalThis.window?.history;
    if (!history) return;
    if (kind === "push") this.#idx += 1;
    if (!history.replaceState) return;
    const state = (csrLocation.state ?? {}) as Record<string, unknown>;
    const nextState = { ...state, __akanRouter: { ...((state.__akanRouter ?? {}) as object), idx: this.#idx } };
    csrLocation.replace(nextState);
  }

  #onPopstate(event: PopStateEvent) {
    const left = csrLocation.entry();
    const landed = CsrLocation.idxOf(event.state);
    const expected = this.#expectedPops.shift();
    if (expected && expected.idx === landed) {
      if (expected.isAllowed) {
        this.#landOn(landed);
        //? A browser runs microtasks between two listeners of a pop, and the one that draws its page comes after this.
        if (expected.onLand) setTimeout(expected.onLand, 0);
      } else {
        expected.onLand?.();
        event.stopImmediatePropagation();
        csrLocation.observe();
      }
      return;
    }
    if (expected) for (const dropped of [expected, ...this.#expectedPops.splice(0)]) dropped.onLand?.();
    if (left.idx === undefined || landed === undefined || landed === left.idx) {
      this.#landOn(landed);
      return;
    }
    const leftIdx = left.idx;
    //? Not through `PendingNavigation`: the server's render worker loads this file, and that one's hook is no server's.
    const drop = globalThis.__AKAN_PENDING_NAVIGATION__?.entry?.drop;
    //? The visitor goes back from a page that has not come, whose entry is unwritten: the pop left the one on screen.
    if (drop && landed < leftIdx) {
      event.stopImmediatePropagation();
      void this.#traverse(landed, leftIdx, false);
      drop();
      return;
    }
    const navigation: NavigationAttempt = {
      kind: "pop",
      isBack: landed < leftIdx,
      from: this.owner.routeShown(left.href),
      to: this.owner.routeShown(csrLocation.href),
    };
    if (!this.owner.asks()) {
      this.owner.guards.overtake(navigation.from, navigation.to ?? undefined);
      this.#landOn(landed);
      return;
    }
    const verdict = this.owner.guards.decide(navigation);
    if (verdict === true) {
      this.#landOn(landed);
      return;
    }
    event.stopImmediatePropagation();
    const reverted = this.#holdFor(this.#traverse(landed, leftIdx, false));
    if (verdict === false) return;
    //? A traversal started before the last one lands may cancel it, so the replay waits for the undo.
    void Promise.all([verdict, reverted]).then(([isAllowed]) => {
      if (isAllowed && this.owner.guards.isNewest(navigation))
        void this.#holdFor(this.#traverse(csrLocation.entry().idx ?? leftIdx, landed, true));
    });
  }

  /** A page opened before the traversal lands would be lost to it. */
  #holdFor(traversal: Promise<void>) {
    const undone = Promise.race([traversal, new Promise<void>((resolve) => setTimeout(resolve, undoWaitMs))]);
    this.undoing = undone;
    void undone.then(() => {
      if (this.undoing === undone) this.undoing = null;
    });
    return traversal;
  }

  #traverse(from: number, to: number, isAllowed: boolean) {
    return new Promise<void>((onLand) => {
      this.#expectedPops.push({ idx: to, isAllowed, onLand });
      globalThis.window.history.go(to - from);
    });
  }

  #landOn(idx: number | undefined) {
    if (idx !== undefined) this.#idx = idx;
    csrLocation.observe();
    //? The RSC client stamps an entry a fragment link pushed in its own listener, after this one.
    if (idx === undefined) setTimeout(() => csrLocation.observe(), 0);
    if (this.#backsAwaitingPopstate === 0) return;
    this.#backsAwaitingPopstate -= 1;
    this.owner.landedBack();
  }
}
