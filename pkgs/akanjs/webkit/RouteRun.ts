import { type RouteOptions, router, type RouterInstance } from "akanjs/client";
import { isThenable, Logger } from "akanjs/common";
import { RedirectCircle } from "../client/redirectCircle";
import { VisitorMove } from "../client/visitorMove";

interface RouteRunOption {
  /** The stack entry whose guard or render runs. */
  entryId: string | undefined;
  /** Whether the visitor is on that entry or on the way to it: a page they have left sends them nowhere. */
  isInFront: () => boolean;
  /** The heads of a page, asked beside its render: a move that may be the render's own is not laid at their door. */
  isAside?: boolean;
  /** A guard asked behind the failure a page shows: once that is gone, its redirect is laid at no other door. */
  isBehind?: boolean;
}

//? A guard that goes on after its redirect is taken for the caller of the next one nobody can be named for this long.
//? Nothing waits for it, and one that stops itself with a promise that never settles is not suspected for ever.
const SUSPECT_MS = 3000;

/**
 * A route's guard or async render while it runs in a CSR app. On the server a redirect throws, so what runs after it
 * does not count; here it returns, several pages' guards run at once, and nothing tells which of them calls once it has
 * awaited. Throwing would run the `catch` a guard has around its requests. So a move is laid at the door of the run
 * that is calling, else of those that end in the same task, as a guard does that has nothing left to do. Any run it may
 * belong to asks again while its page is in front, rather than draw what it may have refused.
 */
export class RouteRun {
  static readonly #running = new Set<RouteRun>();
  static readonly #undecided = new Set<{ running: Set<RouteRun>; ended: RouteRun[]; decided: Promise<void> }>();
  static #calling: RouteRun | null = null;
  static readonly #askers = new WeakMap<RouteOptions, string>();
  /** The router's count at each redirect dropped so: a render in front does not take it for one of its own. */
  static readonly #droppedBehind: number[] = [];

  /** What a CSR app's router instance hands the router, which waits a task before it hands a `replace` over. */
  static readonly routerHooks: Required<Pick<RouterInstance, "noteMove" | "makeRedirect" | "laysUnder">> = {
    laysUnder: true,
    noteMove: (options) => RouteRun.#moved(options),
    makeRedirect: (href, options, make) =>
      RouteRun.#redirect(
        (from) => {
          if (from) RouteRun.#askers.set(options, from);
          make();
        },
        () => Logger.warn(`A page that had redirected, or that the visitor has left, asked to go to ${href}: not made`),
      ),
  };

  /** The entry whose own guard or render asked for the move that carries `options`, when that is certain. */
  static askerOf(options: RouteOptions | undefined): string | undefined {
    return options && RouteRun.#askers.get(options);
  }

  /** Whether a render that began at that count of redirects may have asked for one itself. */
  static hasRedirectedSince(redirects: number): boolean {
    const dropped = RouteRun.#droppedBehind.filter((at) => at > redirects).length;
    return router.redirectCount() - dropped !== redirects;
  }

  #mayHaveMoved = false;
  /** Settles with `hasSentOn`, and never for a run that lets the visitor stay. */
  readonly sentOn: Promise<void>;
  readonly entryId: string | undefined;
  readonly #isInFront: () => boolean;
  readonly #isAside: boolean;
  readonly #isBehind: boolean;
  #noteSentOn: () => void = () => undefined;
  #hasSentOn = false;
  #redirectedAt: number | null = null;
  #isCounted = false;
  #isUnderWay = false;

  constructor({ entryId, isInFront, isAside = false, isBehind = false }: RouteRunOption) {
    this.entryId = entryId;
    this.#isInFront = isInFront;
    this.#isAside = isAside;
    this.#isBehind = isBehind;
    this.sentOn = new Promise((resolve) => (this.#noteSentOn = resolve));
  }

  /** A move of its own, or a redirect that may be: the visitor is not to stay on what this run lets draw. */
  get hasSentOn(): boolean {
    return this.#hasSentOn;
  }

  /** A move was asked for while it ran that is not known to be another's. */
  get mayHaveMoved(): boolean {
    return this.#hasSentOn || this.#mayHaveMoved;
  }

  #sendOn() {
    this.#hasSentOn = true;
    this.#noteSentOn();
  }

  call<Result>(body: () => Result): Result {
    const outer = RouteRun.#calling;
    RouteRun.#calling = this;
    RouteRun.#running.add(this);
    let isGoingOn = false;
    //? Queued before the body's first `await` can be: until then it has asked for nothing but what it calls itself.
    queueMicrotask(() => (this.#isUnderWay = true));
    try {
      const result = body();
      if (isThenable(result)) {
        isGoingOn = true;
        const end = () => this.#end();
        (result as PromiseLike<unknown>).then(end, end);
      }
      return result;
    } finally {
      RouteRun.#calling = outer;
      if (!isGoingOn) this.#end();
    }
  }

  /** Settles once every move asked for so far has been laid at a door. */
  static async decided(): Promise<void> {
    for (const { decided } of [...RouteRun.#undecided]) await decided;
  }

  //? A `push`, `replace` or `back` is made whoever asked for it. Taken for a guard's, a press would have the guard of a
  //? tab passed over and pressed again asked twice before the tab draws.
  static #moved(options: RouteOptions | undefined) {
    //? An app may ask for one move after another with the same options.
    if (options) RouteRun.#askers.delete(options);
    if (!RouteRun.#running.size || (VisitorMove.isMade && !RouteRun.#calling)) return;
    RouteRun.#lay((likely, others) => {
      RouteRun.#countTurnOf([...likely, ...others]);
      for (const run of others) run.#mayHaveMoved = true;
      for (const run of likely) run.#sendOn();
      const asker = likely.length === 1 ? likely[0]?.entryId : undefined;
      if (options && asker) RouteRun.#askers.set(options, asker);
    });
  }

  //? One turn for a run, however many moves it asks for, and one as soon as it asks: a page that never answers after it
  //? sent the visitor on turns with the others.
  static #countTurnOf(runs: RouteRun[]) {
    if (runs.every((run) => run.#isCounted)) return;
    for (const run of runs) run.#isCounted = true;
    RedirectCircle.sentOn();
  }

  //? Made unless it can only be of a page that has redirected already or that the visitor has left.
  static #redirect(make: (from: string | undefined) => void, onDropped: () => void) {
    if (!RouteRun.#running.size) {
      make(undefined);
      return;
    }
    const at = router.redirectCount();
    RouteRun.#lay((likely, others) => {
      if (likely.length && likely.every((run) => run.#isBehind && !run.#isInFront())) {
        for (const run of likely) run.#sendOn();
        RouteRun.#droppedBehind.push(at);
        onDropped();
        return;
      }
      const now = Date.now();
      const isFree = (run: RouteRun) => run.#redirectedAt === null && run.#isInFront();
      const isMade = likely.length
        ? likely.some(isFree)
        : !others.some((run) => now - (run.#redirectedAt ?? 0) < SUSPECT_MS);
      const free = [...likely, ...others].filter(isFree);
      for (const run of others) run.#mayHaveMoved = true;
      for (const run of [...likely, ...free]) run.#sendOn();
      if (!isMade) {
        onDropped();
        return;
      }
      RouteRun.#countTurnOf([...likely, ...others]);
      for (const run of free) run.#redirectedAt = now;
      make(likely.length === 1 ? likely[0]?.entryId : undefined);
    });
  }

  //? `likely` is the run that is calling, or those that ended in the same task, which may be several: `others` ran on.
  //? One that began after the move, as the guard of the page a tap opens does, has not asked for it.
  //? One that is calling leaves only the runs of its own entry in question.
  static #lay(decide: (likely: RouteRun[], others: RouteRun[]) => void) {
    const calling = RouteRun.#calling;
    if (calling) {
      const isOfEntry = (run: RouteRun) => run !== calling && run.entryId === calling.entryId;
      decide([calling], [...RouteRun.#running].filter(isOfEntry));
      return;
    }
    const ended: RouteRun[] = [];
    let settle: () => void = () => undefined;
    const running = new Set(RouteRun.#running);
    const underWay = new Set([...running].filter((run) => run.#isUnderWay));
    const move = { running, ended, decided: new Promise<void>((resolve) => (settle = resolve)) };
    RouteRun.#undecided.add(move);
    setTimeout(() => {
      RouteRun.#undecided.delete(move);
      const callers = ended.filter((run) => underWay.has(run));
      const main = callers.filter((run) => !run.#isAside);
      const isOther = (run: RouteRun) => !run.#isAside && (RouteRun.#running.has(run) || !underWay.has(run));
      decide(main.length ? main : callers, [...running].filter(isOther));
      settle();
    }, 0);
  }

  #end() {
    RouteRun.#running.delete(this);
    for (const { running, ended } of RouteRun.#undecided) if (running.has(this)) ended.push(this);
  }
}
