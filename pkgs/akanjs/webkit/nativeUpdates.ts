"use client";
import { debugFrame } from "akanjs/client";
import { appState, isAkanNativeError, isNativeApp, isNativeShell, updates } from "akanjs/client/native";
import { LineReturn } from "akanjs/common";

interface ShownPage {
  /** Rejects when a module of the page or its layouts cannot load. */
  load: () => Promise<void>;
  /** Whether the page is drawn and stays, rather than sending the visitor on. */
  isShown: () => boolean;
}

//* A release on trial is confirmed once the page its visitor lands on is drawn, with the modules of every page shown on
//* the way loaded, in every native shell, since an unconfirmed trial is rolled back. A phone's web bundle also stays
//* current on its own: a newer one is fetched in the background at start and whenever the app comes back to the front,
//* and runs from the next cold start; `updates.apply()` is for a screen that offers it now. A desktop shell looks for
//* its releases itself and installs one as the app quits (updates.automatic), so a desktop page asks for nothing.
export class NativeUpdates {
  static readonly recheckAfterMs = 10 * 60 * 1000;
  static readonly lookEveryMs = 50;
  //? Half a second in all, for every page on the way together. A page still waiting on the network by then is confirmed
  //? by its modules alone: every shell also takes a second start before that for a failure, and never installs the
  //? release again, so an app closed during a slow first request would lose a good one. Looks are counted, not time, or
  //? a busy device would run out of them before the page had a turn.
  static readonly maxLooks = 10;
  //? In all too, for what looks do not end: a hidden window's timers come once a second, so ten would outlast
  //? updates.readyTimeout, and pages that send the visitor on for ever are left before a look.
  //? They end it only after two turns of the loop: a page that held the thread past them had a redirect under way.
  static readonly maxWaitMs = 2_000;
  static readonly #minTurns = 2;
  static readonly #loads: Promise<void>[] = [];
  static #looks = 0;
  static #turns = 0;
  static #lookUntil: number | null = null;
  static #confirmed = false;
  static #broken = false;
  #lastCheckAt = 0;
  #checking = false;
  //? A shell built before `retryable` gives a lost line and a broken bundle the same error, so of one that does not say
  //? so only the look at the small manifest is owed.
  readonly #line = new LineReturn(() => void this.check(), { timedAttempts: 0 });

  //? A dev build loads its pages through the dev gateway, where a downloaded bundle would only shadow the edited one.
  static get #devBuild() {
    return !!(globalThis as { __AKAN_NATIVE_DEV__?: unknown }).__AKAN_NATIVE_DEV__;
  }

  static get enabled() {
    return isNativeApp() && updates.isSupported("check") && !NativeUpdates.#devBuild;
  }

  //? Only a module that cannot load is the release's own fault: a request that fails or a guard that refuses says
  //? nothing about it, and an outage would roll a good release back for everyone who opened the app during it.
  static confirm(page: ShownPage): () => void {
    if (NativeUpdates.#confirmed || NativeUpdates.#broken || NativeUpdates.#devBuild) return () => undefined;
    if (!isNativeShell() || !updates.isSupported("notifyReady")) return () => undefined;
    let isInFront = true;
    NativeUpdates.#loads.push(page.load());
    const settle = async () => {
      await Promise.all(NativeUpdates.#loads);
      const lookUntil = (NativeUpdates.#lookUntil ??= performance.now() + NativeUpdates.maxWaitMs);
      const isInTime = () => performance.now() < lookUntil || NativeUpdates.#turns < NativeUpdates.#minTurns;
      const mayLook = () => NativeUpdates.#looks < NativeUpdates.maxLooks && isInTime();
      //? Seen twice in a row, since a redirect is under way only a timer after the page that asked for it has settled.
      for (let seen = 0; seen < 2 && mayLook();) {
        await new Promise((resolve) => setTimeout(resolve, NativeUpdates.lookEveryMs));
        NativeUpdates.#turns += 1;
        if (!isInFront) return;
        NativeUpdates.#looks += 1;
        seen = page.isShown() ? seen + 1 : 0;
      }
      if (isInFront) NativeUpdates.#notifyReady();
    };
    settle().catch((error: unknown) => {
      NativeUpdates.#broken = true;
      debugFrame("updates.notifyReady.withheld", { error: String(error) });
    });
    return () => {
      isInFront = false;
    };
  }

  static #notifyReady() {
    if (NativeUpdates.#confirmed || NativeUpdates.#broken) return;
    NativeUpdates.#confirmed = true;
    void updates
      .notifyReady()
      .catch((error: unknown) => debugFrame("updates.notifyReady.failed", { error: String(error) }));
  }

  listen(): () => void {
    if (!NativeUpdates.enabled) return () => undefined;
    const first = window.setTimeout(() => void this.check(), 3_000);
    const stop = appState.listen("change", ({ state }) => {
      if (state === "active" && Date.now() - this.#lastCheckAt >= NativeUpdates.recheckAfterMs) void this.check();
    });
    return () => {
      window.clearTimeout(first);
      this.#line.settle();
      stop();
    };
  }

  async check() {
    if (this.#checking) return;
    this.#checking = true;
    this.#lastCheckAt = Date.now();
    this.#line.hold();
    let isDownloading = false;
    try {
      const found = await updates.check();
      debugFrame("updates.check", { available: found.available, bundle: found.bundle });
      isDownloading = found.available;
      if (isDownloading) await updates.download();
    } catch (error) {
      //? NOT_FOUND is a channel nothing was published to yet, which is not a failure worth a line.
      if (isAkanNativeError(error, "NOT_FOUND")) return;
      debugFrame("updates.check.failed", { error: String(error) });
      const isLineLost = isAkanNativeError(error) && error.retryable;
      if (isDownloading && !isLineLost) this.#lastCheckAt = Date.now();
      else this.#line.owe();
    } finally {
      this.#checking = false;
    }
  }
}
