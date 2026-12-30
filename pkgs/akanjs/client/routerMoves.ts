import { getEnv } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ClientRuntimeError } from "./clientRuntimeError";
import { csrLocation } from "./csrLocation";
import { type NavigationAttempt, NavigationGuards, NavigationRefused } from "./navigationGuards";
import { joinHref } from "./routePath";
import type { RouterAddress } from "./routerAddress";
import { VisitorMove } from "./visitorMove";

interface RouterMovesOwner {
  address: RouterAddress;
  isInitialized: () => boolean;
  /** Settles once the browser stands on the entry on screen again, after a pop a guard was asked about. */
  undoing: () => Promise<void> | null;
  shownHref: () => string;
  canGoBack: () => boolean;
}

interface QueuedMove {
  ask: () => void;
  /** Another press took the place of this one: `navigation()` read behind the move follows that. */
  drop: () => void;
}

/** What stands between a move asked for and the move made: the router's init, the origin and the navigation guards. */
export class RouterMoves {
  readonly guards = new NavigationGuards();
  made = 0;
  redirected = 0;
  /** Moves a press asked for so far. */
  pressed = 0;
  #last: Promise<void> = Promise.resolve();
  /** The last move a guard was asked about, but for an address written behind it, and its press. */
  #asked: NavigationAttempt | null = null;
  #pressAsked: object | null = null;
  #askedMade: Promise<void> = Promise.resolve();
  /** Settles once that move is decided on and what its press goes on to ask for is asked about. */
  #followed: Promise<unknown> = Promise.resolve();
  /** Moves let through as they were asked for. */
  #passed = 0;
  /** Each `replace` that press went on to ask for while a guard thinks about its first move. */
  #next: QueuedMove[] = [];
  //? A page's mount effects run before the root layout's, and the root layout is what initializes the client router.
  #beforeInit: (() => void)[] = [];

  constructor(private readonly owner: RouterMovesOwner) {}

  get last() {
    return this.#last;
  }

  track(result: void | Promise<void>) {
    this.#last = Promise.resolve(result);
    // Observed here so a refusal nobody awaited is not an unhandled rejection; `navigation()` still rejects.
    void this.#last.catch(() => undefined);
  }

  deferredUntilInit(call: () => void) {
    if (this.owner.isInitialized() || getEnv().side === "server") return false;
    this.track(
      new Promise<void>((resolve, reject) => {
        this.#beforeInit.push(() => {
          const pending = this.#last;
          try {
            call();
          } catch (error) {
            Logger.error(`A navigation made before the router was initialized failed: ${String(error)}`);
            reject(error);
            return;
          }
          //? A call that moved nothing left `#last` as it found it, which can be this very promise.
          if (this.#last === pending) resolve();
          else this.#last.then(resolve, reject);
        });
      }),
    );
    return true;
  }

  runDeferred() {
    for (const call of this.#beforeInit.splice(0)) call();
  }

  refusesOffsite(method: "push" | "replace", href: string, external?: boolean) {
    if (external || !this.owner.address.leavesOrigin(href)) return false;
    const message = `router.${method}(${href}) leaves this origin and was refused; pass { external: true } to leave on purpose`;
    Logger.warn(message);
    this.track(Promise.reject(new ClientRuntimeError("offsiteRefused", message)));
    return true;
  }

  guarded(
    kind: "push" | "replace" | "back",
    href: string | null,
    move: () => void | Promise<void>,
    { isBack = kind === "back", isWrite = false }: { isBack?: boolean; isWrite?: boolean } = {},
  ) {
    const { press: asker, isPressed } = VisitorMove;
    if (isPressed) this.pressed += 1;
    const { address } = this.owner;
    if (!this.asks(href)) {
      //? A back with no page to go to moves nothing.
      if (this.guards.size === 0 && (kind !== "back" || this.owner.canGoBack())) {
        this.#passed += 1;
        if (asker && asker !== this.#pressAsked) {
          const under = csrLocation.entry().from;
          const target = href === null ? under && address.routeShown(under) : joinHref(address.pathInfo(href));
          this.guards.overtake(address.routeShown(this.owner.shownHref()), target);
        }
      }
      return this.track(move());
    }
    const navigation: NavigationAttempt = {
      kind,
      isBack,
      from: address.routeShown(this.owner.shownHref()),
      to: href === null ? null : joinHref(address.pathInfo(href)),
    };
    this.guards.leaveOld(navigation);
    const { isThinking } = this.guards;
    const isAsked = this.guards.isAsked(navigation);
    //? It takes the place of what the same press has just opened, as with no guard, not of the page on screen.
    if (kind === "replace" && !isWrite && isThinking && !isAsked && !!asker && asker === this.#pressAsked) {
      return this.#queue(() => VisitorMove.as(asker, () => this.guarded(kind, href, move, { isBack })));
    }
    const press = asker ?? (isAsked ? this.#pressAsked : null);
    const isLater = !!press && press !== this.#pressAsked;
    const undoing = this.owner.undoing();
    //? Like `history.replaceState`, a page that writes its address stops no move that a guard still thinks about, nor
    //? one of the browser's that is made again once it is undone.
    const isBehind = isWrite && !isLater && (isThinking || (!!undoing && !this.guards.isWriteAsked));
    if (!isBehind) {
      this.#asked = navigation;
      this.#pressAsked = press;
      for (const { drop } of this.#next.splice(0)) drop();
    }
    const { guards } = this;
    const passed = this.#passed;
    const isOvertaken = async () => {
      await this.#followed;
      return this.#passed !== passed;
    };
    const verdict = isBehind ? guards.decideBehind(navigation, isOvertaken) : guards.decide(navigation, isWrite);
    if (verdict === true) this.#passed += 1;
    if (verdict === true && !undoing) {
      this.track(move());
      if (!isBehind) this.#askedMade = this.#last;
      return;
    }
    const decided = Promise.all([verdict, undoing]).then(([isAllowed]) => {
      //? One that throws, as to a route no page is at, is over as well, and so gives way to what the press asks for next.
      const made = isAllowed ? (async () => await VisitorMove.as(press, move))() : undefined;
      const next = this.#asked === navigation ? this.#next.splice(0) : [];
      //? A back of the browser's takes the place of all of them.
      const isNext = guards.isNewest(navigation);
      if (next.length && isNext) this.track(made);
      for (const { ask, drop } of next) isNext ? ask() : drop();
      return { isAllowed, made };
    });
    const moved: Promise<void> = decided.then(({ isAllowed, made }) => {
      if (isAllowed === false) throw new NavigationRefused(navigation);
      if (isAllowed) return made;
      if (!isBehind && this.#asked !== navigation) return this.#askedMade;
      //? What took its place is the last move, or a back or forward of the browser's, which `navigation()` never holds.
      if (this.#last !== moved) return this.#last;
    });
    if (!isBehind) {
      this.#askedMade = moved;
      this.#followed = decided;
    }
    //? Behind a step of the browser's that `navigation()` does not hold, it is the last move.
    if (isBehind && isThinking) void moved.catch(() => undefined);
    else this.track(moved);
  }

  #queue(move: () => void) {
    const settled: Promise<void> = new Promise((resolve) => {
      const follow = () => resolve(this.#last === settled ? undefined : this.#last);
      const ask = () => {
        try {
          move();
        } catch (error) {
          this.track(Promise.reject(error));
        }
        follow();
      };
      this.#next.push({ ask, drop: () => queueMicrotask(follow) });
    });
    this.track(settled);
  }

  //? A dev screen replaying a sibling's move was asked over there, and a move off the origin unloads the document,
  //? which only `beforeunload` can hold.
  asks(href: string | null) {
    if (this.guards.size === 0 || globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return false;
    return href === null || !this.owner.address.leavesOrigin(href);
  }
}
