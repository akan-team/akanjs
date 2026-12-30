import { appBuildContract } from "../../common/appBuild";
import { decodeJwtPayload } from "../../common/jwtDecode";
import { EarlyReadsSlot } from "./earlyReads";
import { EnclosedCalls } from "./enclosedCalls";
import { shellAppBuild } from "./shellAppBuild";

export interface BootRead {
  url: string;
  /** Every header but `Authorization`, which is never stored. */
  headers: Record<string, string>;
  /** Sent with the account's token. */
  isSigned: boolean;
}

export interface BootReadRecord {
  v: 1;
  /** A tag of the account whose start sent the reads, `null` for a visitor's. */
  account: string | null;
  reads: BootRead[];
}

interface EarlyRead {
  response: Promise<Response>;
  controller: AbortController;
}

interface Recorder {
  account: string | null;
  authorization: string | null;
  reads: Map<string, BootRead>;
  pendingNum: number;
  quietTimer?: ReturnType<typeof setTimeout>;
  capTimer?: ReturnType<typeof setTimeout>;
  close: () => void;
}

interface BootReadsState {
  early: Map<string, EarlyRead>;
  dropTimer?: ReturnType<typeof setTimeout>;
  //? Set when the app's own boot reaches its requests: a replay that had not left by then has no head start to give.
  isLate: boolean;
  recorder: Recorder | null;
}

const bootReadsStateKey = "__AKAN_BOOT_READS__";

//* The reads a CSR page sends as it starts, sent again at the next start before the bundle has run. A start's GETs are
//* recorded until its first quiet moment; the next start's first script (`webkit/bootReadsEntry`) replays them, and the
//* request the app then makes for the same URL under the same headers takes the response already on its way. It is
//* that request sent early, not an answer kept: nothing is read from an earlier start but which URLs it asked.
//? Free of the akanjs barrels, and its state on `globalThis`: the first script is a bundle of its own.
export class BootReads {
  static readonly maxReads = 48;
  static readonly #maxUrlLength = 2000;
  //? Quiet is counted in turns of the page's own timer, not on the clock: an answer taken at once leaves nothing out
  //? while the page is still busy drawing what asks next, and a timer overdue by that work fires ahead of it.
  static readonly #quietTicks = 6;
  static readonly #tickMs = 100;
  static readonly #recordCapMs = 10_000;
  //? Past this after the app has started, a response no request took is one no page will ask for.
  static readonly #heldMs = 10_000;
  //? For a start that never ends: its early responses may hold every connection the page has to its server.
  static readonly #heldAtMostMs = 60_000;
  static readonly #timeClaims = new Set(["iat", "exp", "nbf", "jti"]);

  static #state(): BootReadsState {
    const globalScope = globalThis as typeof globalThis & { [bootReadsStateKey]?: BootReadsState };
    globalScope[bootReadsStateKey] ??= { early: new Map(), isLate: false, recorder: null };
    return globalScope[bootReadsStateKey];
  }

  static storageKeyOf(appName: string) {
    return EarlyReadsSlot.storageKeyOf(appName);
  }

  /** Puts it where `HttpClient` and `bootCsr` find it; the page's first script calls this, and nothing else holds it. */
  static install() {
    const { take, sent, drop, forget, record, booted } = BootReads;
    EarlyReadsSlot.set({ take, sent, drop, forget, record, booted });
    EnclosedCalls.ofPage();
  }

  //? The claims without the ones a refreshed token changes, hashed: the record names an account and holds none of it.
  static accountOf(jwt: string | null | undefined): string | null {
    if (!jwt) return null;
    try {
      const claims = Object.entries(decodeJwtPayload<Record<string, unknown>>(jwt))
        .filter(([claim]) => !BootReads.#timeClaims.has(claim))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      let hash = 0x811c9dc5;
      for (const char of JSON.stringify(claims)) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
      return (hash >>> 0).toString(36);
    } catch {
      return null;
    }
  }

  static stored(storageKey: string): BootReadRecord | null {
    try {
      const record = JSON.parse(globalThis.localStorage.getItem(storageKey) ?? "null") as BootReadRecord | null;
      return record?.v === 1 && Array.isArray(record.reads) ? record : null;
    } catch {
      return null;
    }
  }

  /** Sends a record's reads; `origins` are the only ones a read, and so the token, may go to. */
  static replay(record: BootReadRecord, { jwt, origins }: { jwt: string | null; origins: readonly string[] }) {
    const state = BootReads.#state();
    if (state.isLate || typeof fetch !== "function" || record.account !== BootReads.accountOf(jwt)) return;
    for (const { url, headers, isSigned } of record.reads.slice(0, BootReads.maxReads)) {
      if (!origins.some((origin) => url.startsWith(`${origin}/`))) continue;
      if (isSigned && !jwt) continue;
      //? The build that recorded a read may be the one an update replaced, and the app's own request names this one.
      const own = headers.Accept
        ? { ...headers, Accept: appBuildContract.acceptOf(headers.Accept, shellAppBuild()) }
        : headers;
      const sent = isSigned ? { ...own, Authorization: `Bearer ${jwt}` } : own;
      const controller = new AbortController();
      const response = EnclosedCalls.ofPage().send(url, { headers: sent, signal: controller.signal });
      //? Unhandled when no request takes it: the taker reads the failure off the same promise.
      response.catch(() => undefined);
      state.early.set(BootReads.#keyOf(url, sent), { response, controller });
    }
    if (state.early.size) BootReads.#dropAfter(BootReads.#heldAtMostMs);
  }

  //? Counted from here, not from when the reads were sent: a slow phone needs longer than that to run the bundle, and
  //? it is the one that can least afford to ask for everything twice.
  /** The app's start is over, and its pages ask from now on. */
  static booted() {
    const { early, recorder } = BootReads.#state();
    if (early.size) BootReads.#dropAfter(BootReads.#heldMs);
    if (recorder) recorder.capTimer ??= setTimeout(recorder.close, BootReads.#recordCapMs);
  }

  static #dropAfter(ms: number) {
    const state = BootReads.#state();
    clearTimeout(state.dropTimer);
    state.dropTimer = setTimeout(BootReads.drop, ms);
  }

  /** The response already on its way for this GET, once: `null` when none was sent early for it. */
  static take(url: string, init: RequestInit): Promise<Response> | null {
    const { early } = BootReads.#state();
    if (!early.size || (init.method && init.method !== "GET")) return null;
    const key = BootReads.#keyOf(url, init.headers as Record<string, string> | undefined);
    const read = early.get(key);
    if (!read) return null;
    early.delete(key);
    const { signal } = init;
    if (!signal) return read.response;
    if (signal.aborted) {
      read.controller.abort(signal.reason);
      return Promise.reject(signal.reason);
    }
    return new Promise<Response>((resolve, reject) => {
      const abort = () => {
        read.controller.abort(signal.reason);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      read.response.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  }

  //? A write may change what a read answers, so a response asked for before it is not handed out after it.
  static drop() {
    const { early } = BootReads.#state();
    for (const { controller } of early.values()) controller.abort();
    early.clear();
  }

  /** Records this start's reads for the next: every GET until none is out for a moment, or the visitor's first input. */
  static record({ storageKey, jwt }: { storageKey: string; jwt: string | null }) {
    const state = BootReads.#state();
    if (typeof window === "undefined") return;
    state.isLate = true;
    state.recorder?.close();
    const close = () => {
      if (state.recorder !== recorder) return;
      state.recorder = null;
      clearTimeout(recorder.quietTimer);
      clearTimeout(recorder.capTimer);
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      BootReads.#store(storageKey, { v: 1, account: recorder.account, reads: [...recorder.reads.values()] });
    };
    const recorder: Recorder = {
      account: BootReads.accountOf(jwt),
      authorization: jwt ? `Bearer ${jwt}` : null,
      reads: new Map(),
      pendingNum: 0,
      close,
    };
    state.recorder = recorder;
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
  }

  /** Notes a GET the page sends; the function it returns is called once the request has settled. */
  static sent(url: string, headers: Record<string, string> | undefined): (() => void) | null {
    const { recorder } = BootReads.#state();
    if (!recorder) return null;
    const { Authorization: authorization, traceparent: _trace, ...rest } = headers ?? {};
    const isOwn = !authorization || authorization === recorder.authorization;
    if (isOwn && url.length <= BootReads.#maxUrlLength && recorder.reads.size < BootReads.maxReads)
      recorder.reads.set(BootReads.#keyOf(url, headers), { url, headers: rest, isSigned: !!authorization });
    clearTimeout(recorder.quietTimer);
    recorder.pendingNum += 1;
    return () => {
      recorder.pendingNum -= 1;
      if (recorder.pendingNum === 0) BootReads.#waitQuiet(recorder, BootReads.#quietTicks);
    };
  }

  static #waitQuiet(recorder: Recorder, ticksLeft: number) {
    if (ticksLeft === 0) return recorder.close();
    recorder.quietTimer = setTimeout(() => BootReads.#waitQuiet(recorder, ticksLeft - 1), BootReads.#tickMs);
  }

  /** Signing out: the record names the URLs an account asked, so it goes with the session. */
  static forget(storageKey: string) {
    const { recorder } = BootReads.#state();
    recorder?.reads.clear();
    recorder?.close();
    BootReads.drop();
    BootReads.#store(storageKey, null);
  }

  static #store(storageKey: string, record: BootReadRecord | null) {
    try {
      if (record?.reads.length) globalThis.localStorage.setItem(storageKey, JSON.stringify(record));
      else globalThis.localStorage.removeItem(storageKey);
    } catch {
      // A WebView with storage off, or a full quota: the next start sends its reads when its code asks, as before.
    }
  }

  //? Without `traceparent`, a new one for every request where a page traces its calls: an early read carries none.
  static #keyOf(url: string, headers: Record<string, string> | undefined) {
    const sorted = Object.entries(headers ?? {})
      .map(([name, value]) => [name.toLowerCase(), value])
      .filter(([name]) => name !== "traceparent")
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `${url}\n${JSON.stringify(sorted)}`;
  }
}
