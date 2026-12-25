import fs from "node:fs";
import path from "node:path";
import type { Logger } from "akanjs/common";
import type { ChangeBatch, ChangeKind } from "akanjs/server/buildContract";
import { CliError } from "../util/cliError";
import { HmrChangeClassifier } from "./hmrChangeClassifier";
import { SourceMtimeIndex } from "./sourceMtimeIndex";

export type { ChangeBatch, ChangeKind };

export interface WatcherOptions {
  roots: string[];
  debounceMs?: number;
  logger: Logger;
  onBatch: (batch: ChangeBatch) => void | Promise<void>;
  /** Delay (ms, default 250) before the mtime re-check; must outlast Bun's ~200ms fs.watch coalescing window. */
  verifyDelayMs?: number;
  /** The longest a save nothing reports waits (ms, default 2,000); longer where one look at the tree takes over 10 ms. */
  pollMs?: number;
  /** Primed before a build read the sources: a save made during that build is then reported instead of taken as known. */
  baseline?: SourceMtimeIndex;
  /** Without a baseline: what was written since then (ms since the epoch, default the start) is reported as a change. */
  since?: number;
}

// Bun delivers at least one fs.watch event per coalescing window but drops the other paths, so events only hasten
// a look and the SourceMtimeIndex decides what changed.
export class HmrWatcher {
  //? macOS reports a save seconds late or never: in a watch's first second, once another watch of the process closed,
  //? and for as long as its fseventsd is busy.
  static readonly pollMs = 2_000;
  //? A look stats every file on several threads at once, so this keeps it to about a fiftieth of one processor.
  static readonly #restPerLook = 200;
  readonly #roots: string[];
  readonly #debounceMs: number;
  readonly #verifyDelayMs: number;
  readonly #pollMs: number;
  readonly #since: number | undefined;
  readonly #onBatch: WatcherOptions["onBatch"];
  readonly #logger: Logger;
  readonly #watchers: fs.FSWatcher[] = [];
  readonly #pending = new Map<string, Exclude<ChangeKind, "ignore">>();
  readonly #hinted = new Set<string>();
  readonly #classifier = new HmrChangeClassifier();
  readonly #index: SourceMtimeIndex;
  readonly #scans = new Set<Promise<void>>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #verifyTimer: ReturnType<typeof setTimeout> | null = null;
  #pollTimer: ReturnType<typeof setTimeout> | null = null;
  #windowStartedAt: number | null = null;
  #stopped = false;
  #priming = false;
  #flushing = false;
  #unreportedChanges = 0;
  #reportedCompensating = false;
  #reportedGaps = "";

  constructor(opts: WatcherOptions) {
    this.#roots = [...new Set(opts.roots.map((r) => path.resolve(r)))];
    this.#debounceMs = opts.debounceMs ?? HmrWatcher.#envDebounceMs() ?? 30;
    this.#verifyDelayMs = opts.verifyDelayMs ?? 250;
    this.#pollMs = opts.pollMs ?? HmrWatcher.pollMs;
    this.#since = opts.since ?? opts.baseline?.primedAt;
    this.#onBatch = opts.onBatch;
    this.#logger = opts.logger;
    this.#index = opts.baseline?.watches(this.#roots)
      ? opts.baseline
      : new SourceMtimeIndex({ roots: this.#roots, classifier: this.#classifier });
  }

  /** Changes the mtime scan found that fs.watch never reported; non-zero means it is compensating for Bun. */
  get unreportedChanges(): number {
    return this.#unreportedChanges;
  }

  /** Installs the watchers before priming, so an edit made while priming is still reported by the event side. */
  async start(): Promise<void> {
    for (const root of this.#roots) {
      try {
        const w = fs.watch(root, { recursive: true, persistent: false }, (_event, filename) => {
          if (!filename) return;
          const abs = path.resolve(root, filename.toString());
          this.#queue(abs);
        });
        //? Linux emits an unreadable subdirectory as an async EPERM error event, which throws when unhandled.
        //? The coverage-gap scan already warns about it, so only other errors are worth a warning here.
        w.on("error", (err: NodeJS.ErrnoException) => {
          if (err.code === "EACCES" || err.code === "EPERM") this.#logger.verbose(`[hmr] ${err.message}`);
          else this.#logger.warn(`[hmr] watcher error under ${root}: ${err.message}`);
        });
        this.#watchers.push(w);
        this.#logger.verbose(`[hmr] watching ${root}`);
      } catch (err) {
        this.#logger.error(`[hmr] failed to watch ${root}: ${CliError.messageOf(err)}`);
      }
    }
    try {
      if (this.#index.primed) this.#scheduleFlush();
      else await this.#prime();
      // At boot: edits under an unreadable root never rebuild, so no later save would surface it.
      this.#reportCoverageGaps();
      this.#logger.verbose(`[hmr] tracking ${this.#index.trackedFileCount} source files for change verification`);
      this.#schedulePoll();
    } catch (err) {
      this.#logger.error(
        `[hmr] mtime index unavailable; falling back to watcher events alone, which drop concurrent saves: ${CliError.messageOf(err)}`,
      );
    }
  }

  async #prime(): Promise<void> {
    this.#priming = true;
    try {
      const written = new Set(await this.#index.prime(this.#since));
      //? What is left is a removal, which no file's time shows, or an older write reported late.
      for (const abs of this.#pending.keys())
        if (!written.has(abs) && this.#index.tracks(abs)) this.#pending.delete(abs);
      for (const abs of written) {
        const kind = this.#classifier.classify(abs);
        if (kind !== "ignore") this.#pending.set(abs, kind);
      }
    } finally {
      this.#priming = false;
      if (this.#pending.size > 0) this.#scheduleFlush();
    }
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    if (this.#verifyTimer) clearTimeout(this.#verifyTimer);
    if (this.#pollTimer) clearTimeout(this.#pollTimer);
    for (const w of this.#watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
  }

  //? A scan stop() interrupts keeps its finds unreported, and the scan has already moved their mtime baseline.
  async close(): Promise<ChangeBatch | null> {
    this.stop();
    await Promise.all(this.#scans);
    await this.#mergeDetectedChanges();
    if (this.#pending.size === 0) return null;
    const batch = { files: Array.from(this.#pending.keys()), kinds: new Set(this.#pending.values()) };
    this.#pending.clear();
    this.#hinted.clear();
    return batch;
  }

  /** Baseline the batch handler's own writes so the verification scan does not rebuild them a second time. */
  async absorb(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.#index.absorb(paths);
  }

  // Once primed, a payload only schedules a scan: Bun also delivers events for paths the scan already emitted,
  // so adding payloads to the batch double-reports a save.
  #queue(abs: string): void {
    const kind = this.#classifier.classify(abs);
    if (!this.#index.primed) {
      // Priming decides over it once it is through; where priming failed, the payload is the only signal there is.
      if (kind === "ignore") return;
      this.#pending.set(abs, kind);
      if (!this.#priming) this.#scheduleFlush();
      return;
    }
    // An ignored path (a build's .akan/ burst) still marks a coalescing window that may hide a real save.
    if (kind === "ignore") {
      this.#scheduleVerify();
      return;
    }
    // Diagnostics only, for `unreportedChanges`; it never decides what is in a batch.
    this.#hinted.add(abs);
    this.#scheduleFlush();
  }

  #scheduleFlush(): void {
    this.#windowStartedAt ??= Date.now();
    if (this.#flushing) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flush(), this.#debounceMs);
  }

  #flush(): void {
    this.#timer = null;
    if (this.#stopped || this.#flushing) return;
    void this.#drain();
  }

  async #drain(): Promise<void> {
    this.#flushing = true;
    try {
      while (!this.#stopped) {
        await this.#mergeDetectedChanges();
        //? stop() can land while the scan runs; a batch handed over after it reaches an owner that has moved on.
        if (this.#stopped) break;
        if (this.#pending.size === 0) {
          this.#windowStartedAt = null;
          break;
        }
        const settlesIn = this.#index.settlesIn(this.#pending.keys());
        if (settlesIn > 0) {
          await Bun.sleep(settlesIn);
          continue;
        }
        const files = Array.from(this.#pending.keys());
        const kinds = new Set(this.#pending.values());
        const flushAt = Date.now();
        const trace = { eventAt: this.#windowStartedAt ?? flushAt, flushAt };
        this.#windowStartedAt = null;
        this.#pending.clear();
        this.#hinted.clear();
        try {
          await this.#onBatch({ files, kinds, trace });
        } catch (e) {
          this.#logger.error(`[hmr] onBatch error: ${CliError.messageOf(e)}`);
        }
      }
    } finally {
      this.#flushing = false;
      if (!this.#stopped && this.#pending.size > 0) this.#timer = setTimeout(() => this.#flush(), this.#debounceMs);
      else this.#scheduleVerify();
    }
  }

  #mergeDetectedChanges(): Promise<void> {
    const scan = this.#collectDetectedChanges().finally(() => this.#scans.delete(scan));
    this.#scans.add(scan);
    return scan;
  }

  async #collectDetectedChanges(): Promise<void> {
    const detected = await this.#index.collectChanges().catch((err) => {
      this.#logger.error(`[hmr] mtime scan failed: ${CliError.messageOf(err)}`);
      return [] as string[];
    });
    this.#reportCoverageGaps();
    let unreported = 0;
    for (const abs of detected) {
      const kind = this.#classifier.classify(abs);
      if (kind === "ignore") continue;
      if (!this.#hinted.has(abs)) unreported += 1;
      this.#pending.set(abs, kind);
    }
    if (unreported === 0) return;
    this.#unreportedChanges += unreported;
    if (!this.#reportedCompensating) {
      this.#reportedCompensating = true;
      this.#logger.verbose(
        `[hmr] recovered ${unreported} change(s) that fs.watch did not report; Bun coalesces concurrent saves and drops all but one, so changes are resolved by mtime`,
      );
    }
    this.#logger.verbose(
      `[hmr] mtime scan found ${unreported} change(s) fs.watch never reported (${this.#unreportedChanges} total)`,
    );
  }

  #reportCoverageGaps(): void {
    const gaps = this.#index.coverageGaps;
    const key = gaps
      .map((gap) => `${gap.code}:${gap.path}`)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .join("|");
    if (key === this.#reportedGaps) return;
    this.#reportedGaps = key;
    if (gaps.length === 0) {
      this.#logger.info("[hmr] all watch roots readable again; change detection is complete");
      return;
    }
    const shown = gaps
      .slice(0, 3)
      .map((gap) => `${gap.path} (${gap.code})`)
      .join(", ");
    const rest = gaps.length > 3 ? ` and ${gaps.length - 3} more` : "";
    this.#logger.warn(
      `[hmr] cannot read ${gaps.length} path(s), so edits underneath them will not rebuild: ${shown}${rest}`,
    );
  }

  static #envDebounceMs(): number | null {
    const raw = process.env.AKAN_DEV_WATCH_DEBOUNCE_MS;
    const ms = raw ? Number(raw) : Number.NaN;
    return Number.isInteger(ms) && ms >= 0 ? ms : null;
  }

  // A write in the same window as a delivered event raises no event of its own, so one scan follows each window.
  #scheduleVerify(): void {
    if (this.#stopped || this.#verifyDelayMs <= 0) return;
    if (this.#verifyTimer) clearTimeout(this.#verifyTimer);
    this.#verifyTimer = setTimeout(() => {
      this.#verifyTimer = null;
      void this.#verify();
    }, this.#verifyDelayMs);
  }

  #schedulePoll(): void {
    if (this.#stopped) return;
    const waitMs = Math.max(this.#pollMs, this.#index.scanMs * HmrWatcher.#restPerLook);
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null;
      void this.#verify().finally(() => this.#schedulePoll());
    }, waitMs);
    this.#pollTimer.unref();
  }

  // Terminates: build output lands in ignored .akan/ and codegen writes are content-guarded, so a rebuild moves no
  // tracked mtime; only an unsettled directory schedules another scan.
  async #verify(): Promise<void> {
    if (this.#stopped || this.#flushing) return;
    await this.#mergeDetectedChanges();
    //? Its own loop takes what this scan found; a second one would scan between a batch's codegen and its absorb.
    if (this.#flushing) return;
    if (this.#pending.size > 0) await this.#drain();
    else if (this.#index.hasUnsettledDirs) this.#scheduleVerify();
  }
}
