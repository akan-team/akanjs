import { spyOn } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import type { CsrContextType } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act } from "react";
import { VisitorMove } from "../client/visitorMove";
import type { CSR } from "../ui/System/CSR";
import { type CsrFrame, loadCsrFrame } from "./csrFrame.fixture";
import { CsrPendingNavigation } from "./csrPendingNavigation";
import { WalkModel } from "./csrWalkModel.fixture";
import { WalkPages } from "./csrWalkPages.fixture";
import { indexPath, isPagesOwn, pathOf, type Walk, type WalkAct, type WalkAsk } from "./csrWalkPlan.fixture";
import { traversalMs, WalkHistory } from "./walkHistory.fixture";

const awayOrigin = "https://away.example";
/** Longer than any page of a walk waits, so nothing is still to come once so much time has changed nothing. */
const pagesRestMs = 500;
/** Longer than a slide, which a page that goes back by itself still plays after the time it waits. */
const slideRestMs = 400;
const restLimitMs = 10_000;
/** A page drawn out of sight takes the place of the one on screen well before the end of the wait for it. */
const lateMs = 1500;

const isSeen = (element: Element) => {
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (at.hasAttribute("inert") || at.getAttribute("aria-hidden") === "true") return false;
    if (at instanceof HTMLElement && at.style.display === "none") return false;
  }
  return true;
};

const addressOf = (href: string) => href.replace(/^\/en/, "");

//? The test DOM's own animations end by the real clock, and a slide would outlast the walk.
const animatedByTheClock: Element["animate"] = (_, options) => {
  const { promise, resolve, reject } = Promise.withResolvers<Animation>();
  promise.catch(() => undefined);
  const timer = setTimeout(() => resolve(animation), typeof options === "number" ? options : Number(options?.duration));
  const cancel = () => {
    clearTimeout(timer);
    reject(new DOMException("cancelled", "AbortError"));
  };
  const animation = { finished: promise, cancel } as unknown as Animation;
  return animation;
};

const show = (visibility: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: visibility, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

type Mounted = ReturnType<CsrFrame["mountFrame"]>;

const stateOf = ({ seen, container }: Mounted) => {
  const { history, phase, pendingLocation, transUnit, transUnitRange } = seen.latest as CsrContextType;
  const { locations, idx } = history.current;
  const mains = [...document.querySelectorAll<HTMLElement>("main[data-page]")];
  const isShown = (selector: string) => [...container.querySelectorAll(selector)].some(isSeen);
  return {
    stack: locations.slice(0, idx + 1).map(({ href }) => addressOf(href)),
    entryId: locations[idx].entryId,
    idx,
    phase,
    pendingId: pendingLocation?.entryId,
    isOnItsWay: !!pendingLocation || !!CsrPendingNavigation.target() || !!globalThis.__AKAN_PENDING_NAVIGATION__?.entry,
    mains,
    offset: Math.abs(transUnit.get() - transUnitRange[1]),
    shown: mains.filter(isSeen).map((main) => main.textContent ?? ""),
    isLoading: isShown("[data-loading]"),
    isError: isShown('[role="alert"]'),
  };
};

/** Walks a visitor through the app of a plan, as `CSR.Wrapper` draws it, and compares it with the model as it rests. */
export class CsrWalker {
  readonly #frame: CsrFrame;
  readonly #wrapper: (typeof CSR)["Wrapper"];
  readonly #pages: WalkPages;
  readonly #history = new WalkHistory();
  readonly #animate = Element.prototype.animate;
  readonly #renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
  #isAway = false;

  private constructor(frame: CsrFrame, wrapper: (typeof CSR)["Wrapper"]) {
    this.#frame = frame;
    this.#wrapper = wrapper;
    this.#pages = new WalkPages(frame.client);
    Element.prototype.animate = animatedByTheClock;
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    window.__AKAN_MOBILE_TARGET__ = { name: "walk", indexPath, allowedServerOrigins: [awayOrigin] };
    resetEnvCache();
  }

  static async load(): Promise<CsrWalker> {
    const frame = await loadCsrFrame();
    const { CSR } = await import("../ui/System/CSR");
    return new CsrWalker(frame, CSR.Wrapper);
  }

  async close() {
    await this.#frame.close();
    this.#history.restore();
    Element.prototype.animate = this.#animate;
    delete window.__AKAN_MOBILE_TARGET__;
    if (this.#renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
    else process.env.AKAN_PUBLIC_RENDER_ENV = this.#renderEnv;
    resetEnvCache();
  }

  /** What is wrong with where the walk comes to rest, or on the way back from there. */
  async faultOf(walk: Walk): Promise<string | null> {
    const quiet = [
      ...(["error", "warn", "info"] as const).map((level) => spyOn(Logger, level).mockImplementation(() => undefined)),
      spyOn(console, "error").mockImplementation(() => undefined),
    ];
    show("visible");
    //? What the walk before was led through counts towards a circle of redirects until somebody acts.
    window.dispatchEvent(new Event("pointerdown"));
    this.#pages.begin();
    const { asksMs } = walk;
    const asks = () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), asksMs));
    const stopsAsking = asksMs === undefined ? null : this.#frame.client.router.addNavigationGuard(asks);
    let fault: string | null = null;
    try {
      fault = await this.#walkThrough(walk, this.#mount(walk));
    } catch (error) {
      fault = `crashed: ${String(error).split("\n")[0]}`;
    }
    stopsAsking?.();
    await this.#frame.close().catch(() => undefined);
    if (this.#isAway) this.#switchServer();
    //? What a fault left on its way ends before the next walk begins.
    await this.#elapse(fault ? restLimitMs : 1);
    for (const spy of quiet) spy.mockRestore();
    return this.#pages.isUndecided ? null : fault;
  }

  #mount({ opensOn, pages }: Walk): Mounted {
    const { csrContext } = this.#frame.client;
    const Wrapper = this.#wrapper;
    this.#history.open(`/en${opensOn}`);
    const screens = pages.map((page) => this.#pages.screenOf(page));
    return this.#frame.mountFrame(`/en${opensOn}`, screens, {
      draws: (values) => (
        <csrContext.Provider value={values}>
          <Wrapper appName="csrvaluestest" lang="en">
            {null}
          </Wrapper>
        </csrContext.Provider>
      ),
    });
  }

  async #walkThrough(walk: Walk, mounted: Mounted): Promise<string | null> {
    const model = new WalkModel(walk, indexPath);
    //? A move that takes the place of another is asked about once that one is.
    const backMs = walk.pages.flatMap(({ goesBackMs }) => goesBackMs ?? []).map((ms) => ms + slideRestMs);
    const restMs = Math.max(pagesRestMs, ...backMs) + 2 * (walk.asksMs ?? 0);
    const rests = async (when: string) => {
      const fault = (await this.#comesToRest(mounted, restMs)) ?? this.#faultAtRest(mounted, walk);
      const wrong = fault ?? model.rest(stateOf(mounted).stack);
      return wrong && `${when}: ${wrong}`;
    };
    for (const [turn, move] of walk.moves.entries()) {
      if (move.after === "rest") {
        const fault = await rests(turn ? `after move ${turn}` : "as it opens");
        if (fault) return fault;
      } else await this.#elapse(move.after);
      const shown = stateOf(mounted).stack.at(-1) ?? "";
      model.ask(move, shown);
      const hasGoneOn = await this.#perform(move, shown);
      if (move.and && hasGoneOn) model.goOn(move.and, shown);
      //? Nobody presses again before the browser has landed, or the server has changed.
      if (/^browser|^switch/.test(move.does)) await this.#frame.elapse(traversalMs + 1);
    }
    const fault = await rests("at the end");
    if (fault) return fault;
    for (let left = stateOf(mounted).idx; left > 0; left--) {
      model.ask({ does: "back" }, "");
      await this.#perform({ does: "back" }, "");
      const wrong = await rests(`back to ${left}`);
      if (wrong) return wrong;
    }
    return null;
  }

  /** Whether the press went on to its second move: a page no longer on screen runs no effect. */
  async #perform(move: WalkAsk, shown: string): Promise<boolean> {
    const { and } = move;
    let hasGoneOn = false;
    const goOn = () => {
      if (!and) return;
      hasGoneOn = true;
      this.#make(and, shown);
    };
    if (move.by === "timer") this.#pages.noteMove(shown, "to" in move ? move.to : undefined);
    if (isPagesOwn(move) || move.does === "hide" || move.does === "show") {
      await act(async () => this.#make(move, shown));
      return false;
    }
    //? The event a browser calls the handlers of a press with, and the effects of what they draw.
    if (/^push|^link|^replace|^back|^shallow/.test(move.does))
      Object.defineProperty(window, "event", { value: { type: "click", isTrusted: true }, configurable: true });
    try {
      await act(async () => {
        window.dispatchEvent(new Event("pointerdown"));
        if (move.by === "button") this.#make(move, shown);
        else VisitorMove.make(() => this.#make(move, shown));
        if (and?.by === "handler") goOn();
        else if (and) this.#pages.runInEffect(goOn);
      });
    } finally {
      Reflect.deleteProperty(window, "event");
      this.#pages.dropEffect();
    }
    return hasGoneOn;
  }

  #make(asked: WalkAct, shown: string) {
    const { router } = this.#frame.client;
    if (asked.does === "hide" || asked.does === "show") return show(asked.does === "show" ? "visible" : "hidden");
    if (asked.does === "switch") return this.#switchServer(asked.to);
    if (asked.does === "browserBack") return window.history.back();
    if (asked.does === "browserForward") return window.history.forward();
    if (asked.does === "push" || asked.does === "replace") return router[asked.does](asked.to);
    if (asked.does === "link") return router.enterDeepLink(asked.to);
    if (asked.does === "launch") return router.enterDeepLink(asked.to, { resetStack: true });
    if (asked.does === "refresh") return router.refresh();
    if (asked.does !== "shallow") return router.back();
    const href = asked.query ? `${pathOf(shown)}?${asked.query}` : pathOf(shown);
    return router.replace(href, { shallow: true, scrollToTop: false });
  }

  #switchServer(href?: string) {
    this.#isAway = !this.#isAway;
    const { router, setServerOrigin } = this.#frame.client;
    const switched = setServerOrigin(this.#isAway ? awayOrigin : null, { href });
    //? It is refused where another move takes the place of its own.
    void switched.then(() => (href ? undefined : router.refresh())).catch(() => undefined);
  }

  async #elapse(ms: number) {
    for (let waited = 0; waited < ms; waited += 10) await this.#frame.elapse(Math.min(10, ms - waited));
  }

  async #comesToRest(mounted: Mounted, restMs: number): Promise<string | null> {
    let last = "";
    let still = 0;
    let awaited: { id?: string; ms: number } = { ms: 0 };
    for (let waited = 0; waited < restLimitMs && still < restMs; waited += 25) {
      await this.#frame.elapse(25);
      const { stack, phase, pendingId, isOnItsWay, shown, isLoading, isError } = stateOf(mounted);
      const now = JSON.stringify([stack, shown, isError, this.#pages.mounts]);
      still = now === last && phase === "idle" && !isOnItsWay && !isLoading ? still + 25 : 0;
      last = now;
      awaited = { id: pendingId, ms: pendingId && pendingId === awaited.id ? awaited.ms + 25 : 0 };
      if (awaited.ms >= lateMs) return "a page is kept waiting out of sight";
    }
    return null;
  }

  /** What no walk may leave behind, wherever it leads. */
  #faultAtRest(mounted: Mounted, { pages }: Walk): string | null {
    const { stack, entryId, idx, phase, isOnItsWay, mains, offset, shown, isLoading, isError } = stateOf(mounted);
    const top = stack[idx];
    if (phase !== "idle" || isOnItsWay) return `at rest, yet a move is on its way (${phase})`;
    if (isError) return `${top} shows an error`;
    if (shown.length !== 1)
      return isLoading ? `${top} is left loading` : `${top} is blank or doubled: ${shown.join(" ")}`;
    if (shown[0] !== top) return `the page on screen is ${shown[0]}, the stack is on ${top}`;
    if (offset) return `${top} is ${offset} out of its place`;
    const twice = [...Map.groupBy(mains, (main) => main.dataset.entry)].find(([, of]) => of.length > 1);
    if (twice) return `${twice[1][0].textContent} is mounted twice as one entry`;
    const doubled = pages.find(
      ({ name, cache }) => cache && mains.filter((main) => main.dataset.page === name).length > 1,
    );
    if (doubled) return `/${doubled.name}, which its route keeps, is mounted twice`;
    const { entries, at, state } = this.#history;
    const browser = entries.slice(0, at + 1).map(({ href }) => addressOf(href));
    if (browser.join(" ") !== stack.join(" "))
      return `the browser has ${browser.join(" ")}, the stack ${stack.join(" ")}`;
    const isSameEntry = (state as { akanEntryId?: string } | null)?.akanEntryId === entryId;
    return idx > 0 && !isSameEntry ? `the browser stands on another entry of ${top}` : null;
  }
}
