import { fetch as client } from "akanjs/client";
import { csrLocation } from "../../client/csrLocation";

const minuteMs = 60_000;
const untouchedMs = 5 * minuteMs;
const longestWaitMs = 32 * minuteMs;
const steadyLooks = 3;
const touches = ["pointerdown", "wheel", "keydown", "input"] as const;
const openParts = [
  "dialog[open]",
  '[aria-modal="true"]',
  'button[aria-busy="true"]',
  '[role="log"][aria-busy="true"]',
].join();

//? Read here anew, not out of `fetch/client/oldPage.ts`, which would be in a page twice and each copy ask once.
const ownBuiltAt = () =>
  globalThis.__AKAN_BUILT_AT__ ?? Number(document.querySelector<HTMLElement>("base")?.dataset.akanBuiltAt);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isPlaying = () =>
  [...document.querySelectorAll<HTMLMediaElement>("video, audio")].some(
    ({ paused, ended, loop, error }) => !paused && !ended && !loop && !error,
  );
//? In a playlist the end of a film is the one moment at which none plays.
const nextMoment = () =>
  new Promise<void>((resolve) => {
    const come = () => {
      clearTimeout(timer);
      document.removeEventListener("ended", come, true);
      resolve();
    };
    const timer = setTimeout(come, minuteMs);
    document.addEventListener("ended", come, true);
  });

//? Asked for as a reload asks: where that would end at a sign-in, at a build that does not start or at a cache's former
//? document, the page stays as it is.
const builtAtThere = async () => {
  const address = new URL(window.location.href);
  //? A server of browser-drawn pages alone takes a script's request for that of a missing file, but for this name.
  if (!globalThis.__AKAN_BUILT_AT__) address.searchParams.set("csr", "true");
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), minuteMs);
  try {
    const answer = await fetch(address, { cache: "no-store", headers: { accept: "text/html" }, signal: limit.signal });
    if (!answer.ok || answer.redirected) return undefined;
    const html = await answer.text();
    //? A page that is drawn in parts names its redirect after the head, in a script of the answer.
    if (html.includes('>["redirect",')) return undefined;
    const [, ssr, csr] = html.match(/"builtAt":(\d+)|data-akan-built-at="(\d+)"/) ?? [];
    return Number(ssr ?? csr) || undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

/** Has a page that nobody uses take the build its server came back with. */
export class UnattendedPage {
  //? The page's own opening counts as a touch, so it loads itself anew once in five minutes at most.
  #touchedAt = 0;
  #isAway = false;
  #isCounting = false;
  #round = 0;
  readonly #isKept: () => boolean;

  /** `isLate`: this file came only at a later try, so that the socket may have left and come back unseen. */
  constructor(isKept: () => boolean, isLate = false) {
    this.#isKept = isKept;
    for (const touch of touches) document.addEventListener(touch, this.#touched, { capture: true, passive: true });
    client.ws.on("disconnect", this.#gone);
    client.ws.on("connect", this.#back);
    this.#isAway = isLate;
    this.#back();
  }

  leave() {
    this.#round++;
    for (const touch of touches) document.removeEventListener(touch, this.#touched, true);
    client.ws.off("disconnect", this.#gone);
    client.ws.off("connect", this.#back);
  }

  #touched = () => {
    this.#touchedAt = performance.now();
  };
  #gone = () => {
    this.#isAway = true;
  };
  #back = () => {
    if (!this.#isAway || !ownBuiltAt()) return;
    this.#isAway = false;
    //? Some proxies end every socket within a minute, and a count begun anew each time would never get to three.
    if (!this.#isCounting) void this.#look(++this.#round);
  };

  //? A reload would end a full screen that a button of the page began, and no page may begin one by itself.
  #isUsed() {
    const isTouched = performance.now() - this.#touchedAt < untouchedMs;
    return isTouched || !!document.fullscreenElement || !!document.querySelector(openParts) || this.#isKept();
  }

  async #look(round: number) {
    //? Many walls lose one server at once.
    let waitMs = Math.random() * minuteMs;
    let sameMs = minuteMs;
    let seen: number | undefined;
    //? While servers are replaced one after another a former one may still answer, so a single look settles nothing.
    let steady = 0;
    while (true) {
      await sleep(waitMs);
      while (round === this.#round && (isPlaying() || this.#isUsed())) await nextMoment();
      if (round !== this.#round) return;
      const builtAt = await builtAtThere();
      if (round !== this.#round) return;
      steady = builtAt === seen ? steady + 1 : 1;
      seen = builtAt;
      const isOther = !!builtAt && builtAt !== ownBuiltAt();
      const isDue = isOther && steady >= steadyLooks && !this.#isUsed();
      this.#isCounting = isOther && !isDue;
      if (isDue) return csrLocation.reload();
      if (!isOther && sameMs > longestWaitMs) return;
      waitMs = isOther ? minuteMs : sameMs;
      if (!isOther) sameMs *= 2;
    }
  }
}
