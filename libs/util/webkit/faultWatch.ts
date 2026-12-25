import { CallName, type EarlyFaults, FaultBuffer, type FaultRow, FaultSketch, RepeatCount } from "@libs/util/common";
import { storage } from "akanjs/client";

import { PageInk } from "./pageInk";

type SketchKind = Parameters<typeof FaultSketch.of>[0];

interface HeldFaults {
  rows: FaultRow[];
  lostFiles: string[];
}

interface FaultWatchOptions {
  place: string;
  onFaults: (rows: FaultRow[]) => Promise<void> | void;
  onLostFile?: () => Promise<void> | void;
  ignored?: string;
  cover?: string;
}

//* Tells what breaks in this page: errors nobody caught, a crashed view, a file of the build that did not come, a screen that stays empty, a call that goes round in a circle. It only listens and looks; it changes nothing on the page itself and never tries a report again.
export class FaultWatch {
  static readonly lookMs = 4_000;
  static readonly blankLooks = 3;
  static readonly coveredLooks = 15;
  static readonly #heldKey = "akan.faults";
  static readonly #filesAsked = 4;
  static readonly #ownFile = /^\/_akan\/.*\.(?:js|css)$/;
  static #running: FaultWatch | null = null;
  #options: FaultWatchOptions;
  readonly #buffer = new FaultBuffer();
  readonly #calls = new RepeatCount();
  readonly #seen = new WeakSet<object>();
  readonly #asked = new Set<string>();
  readonly #lostFiles = new Set<string>();
  readonly #untold: FaultRow[] = [];
  #blankNum = 0;
  #coveredNum = 0;

  constructor(options: FaultWatchOptions) {
    this.#options = options;
  }

  //? One for the page, for good: an error nobody caught makes React take its whole tree down, and a watch that ended with its component would miss the very page it is for.
  static keep(options: FaultWatchOptions) {
    if (FaultWatch.#running) FaultWatch.#running.#options = options;
    else (FaultWatch.#running = new FaultWatch(options)).#start();
  }

  #start() {
    window.addEventListener("error", (event) => this.#onError(event), true);
    window.addEventListener("unhandledrejection", (event) => this.#onRejection(event));
    window.addEventListener("pagehide", () => this.#hold());
    document.addEventListener("visibilitychange", () => this.#flush(true));
    this.#watchViews();
    this.#watchFiles();
    this.#takeEarly();
    void this.#takeHeld();
    window.setInterval(() => this.#look(), FaultWatch.lookMs);
  }

  //? React hands an error a boundary caught to `console.error` alone, and akanjs leaves it there in an app's own bundle. A file that did not come while a person moves is told in a `console.warn` alone, just before akanjs loads the page anew.
  #watchViews() {
    this.#hear("error", ([said]) => {
      if (said instanceof Error) this.#note("caught", said);
    });
    this.#hear("warn", ([said]) => this.#onLost(FaultSketch.lostFileOf(said)));
  }

  #hear(level: "error" | "warn", onSaid: (said: unknown[]) => void) {
    const original = console[level];
    console[level] = (...said: unknown[]) => {
      original.apply(console, said);
      onSaid(said);
    };
  }

  #watchFiles() {
    if (typeof PerformanceObserver === "undefined") return;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) this.#onFile(entry);
    });
    observer.observe({ type: "resource", buffered: true });
  }

  #onFile({ name, initiatorType, startTime, responseStatus }: PerformanceResourceTiming) {
    if (initiatorType === "fetch" || initiatorType === "xmlhttprequest") {
      const call = CallName.of(name);
      for (const { name: message, num } of call ? this.#calls.add(call, startTime) : [])
        this.#add({ kind: "circle", message, num });
    } else if (responseStatus >= 400) this.#onLost(name);
  }

  //? A lost network and a file a release took away look the same here, and Chrome names status 0 for files that came: the server is asked once whether it has the file.
  #onLost(file: string | null | undefined) {
    const url = file ? CallName.urlOf(file, window.location.href) : null;
    if (url?.origin !== window.location.origin || !FaultWatch.#ownFile.test(url.pathname)) return;
    if (this.#asked.has(url.href) || this.#asked.size >= FaultWatch.#filesAsked) return;
    this.#asked.add(url.href);
    this.#lostFiles.add(url.href);
    void fetch(url.href, { method: "HEAD", cache: "no-store" }).then(
      ({ status }) => {
        this.#lostFiles.delete(url.href);
        if (status < 400) return;
        this.#add({ kind: "chunk", message: `status ${status}` });
        if (status === 404) void this.#options.onLostFile?.();
      },
      () => undefined,
    );
  }

  #onError(event: Event) {
    if (event instanceof ErrorEvent) return this.#note("error", event.error ?? event.message);
    const { target } = event;
    if (target instanceof HTMLScriptElement) this.#onLost(target.src);
    if (target instanceof HTMLLinkElement) this.#onLost(target.href);
  }

  #onRejection(event: Event) {
    this.#note("rejection", (event as PromiseRejectionEvent).reason);
  }

  #note(kind: SketchKind, error: unknown) {
    if (typeof error === "object" && error !== null) {
      if (this.#seen.has(error)) return;
      this.#seen.add(error);
    }
    this.#onLost(FaultSketch.lostFileOf(error));
    const row = FaultSketch.of(kind, error, this.#options.place);
    if (row) this.#buffer.add(row, Date.now());
  }

  #add(row: Pick<FaultRow, "kind"> & Partial<FaultRow>) {
    this.#buffer.add({ name: "", message: "", place: this.#options.place, code: "", num: 1, ...row }, Date.now());
  }

  #look() {
    if (document.visibilityState === "visible") {
      const { ignored = "", cover = "" } = this.#options;
      this.#blankNum = PageInk.isBlank({ ignored }) ? this.#blankNum + 1 : 0;
      this.#coveredNum = PageInk.isCovered({ cover }) ? this.#coveredNum + 1 : 0;
      if (this.#blankNum === FaultWatch.blankLooks) this.#add({ kind: "blank" });
      if (this.#coveredNum === FaultWatch.coveredLooks) this.#add({ kind: "stalled", message: "waiting" });
    }
    this.#flush();
  }

  #flush(isLeaving = false) {
    const rows = this.#buffer.take(Date.now(), isLeaving);
    if (rows.length) void this.#tell(rows);
  }

  //? What tells may itself be a file a release took away, and a page may be left while it tells: until told, the rows wait for the next page.
  async #tell(rows: FaultRow[]) {
    this.#untold.push(...rows);
    try {
      await this.#options.onFaults(rows);
      const left = this.#untold.filter((row) => !rows.includes(row));
      this.#untold.splice(0, this.#untold.length, ...left);
    } catch {
      //? The rows stay among the untold.
    }
  }

  //? A page on its way out has its calls cut, so the next page tells, and asks for the files this one was still asking for.
  #hold() {
    const rows = [...this.#untold.splice(0), ...this.#buffer.take(Date.now(), true)];
    const held: HeldFaults = { rows, lostFiles: [...this.#lostFiles] };
    if (!held.rows.length && !held.lostFiles.length) return;
    void storage.setItem(FaultWatch.#heldKey, JSON.stringify(held)).catch(() => undefined);
  }

  async #takeHeld() {
    try {
      const held = await storage.getItem(FaultWatch.#heldKey);
      if (!held) return;
      await storage.removeItem(FaultWatch.#heldKey);
      const { rows, lostFiles } = JSON.parse(held) as HeldFaults;
      for (const row of rows) this.#buffer.add(row, Date.now());
      for (const file of lostFiles) this.#onLost(file);
    } catch {
      //? A browser that keeps nothing loses only the last page's faults.
    }
  }

  #takeEarly() {
    const early = (window as { __earlyFaults?: EarlyFaults }).__earlyFaults;
    if (!early || early.isTaken) return;
    early.isTaken = true;
    for (const event of early.list.splice(0))
      if (event.type === "error") this.#onError(event);
      else this.#onRejection(event);
  }
}
