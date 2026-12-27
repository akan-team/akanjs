import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { errorMessage } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { desktopBackgroundFor } from "../../../packages/desktop/src/background.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { DesktopAccountKeeper } from "../../account/src/desktopAccount.ts";
import { createScopedPaths, type Dirs } from "../../filesystem/src/desktopPath.ts";
import { checkScope } from "../../http/src/common.ts";
import { checkPlan, MAX_PARTS, PATIENCE } from "./common.ts";
import { DesktopRecords, isLost, type TransferRecord } from "./desktopRecords.ts";
import { attempt, type Outcome, writeForm } from "./desktopRequest.ts";
import type { Transfer, TransferEnd, TransferKind } from "./index.ts";

const PROGRESS_EVERY = 250;
const LONGEST_PAUSE = 60_000;

export interface DesktopTransfersOptions {
  dirsFor: (ctx: DesktopContext) => Dirs;
  send: typeof fetch;
  /** Before the second try; doubled with each one that brings nothing. */
  retryAfter: number;
  /** How long a page that has just started has to listen before the background page is told instead. */
  pageStarts: number;
}

export class DesktopTransfers implements DesktopAccountKeeper {
  readonly #ctx: DesktopContext;
  readonly #options: DesktopTransfersOptions;
  readonly #records: DesktopRecords;
  readonly #paths: ReturnType<typeof createScopedPaths>;
  readonly #running = new Map<string, AbortController>();
  /** Ends the background page is working on. */
  readonly #handed = new Set<string>();
  #late: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(ctx: DesktopContext, options: DesktopTransfersOptions) {
    this.#ctx = ctx;
    this.#options = options;
    this.#paths = createScopedPaths(options.dirsFor);
    // A debug build runs beside the release app, which has the same folder.
    this.#records = new DesktopRecords(join(ctx.appLocalDataDir, ctx.dev ? "transfers-dev" : "transfers"));
  }

  open() {
    for (const record of this.#records.load()) {
      if (record.end) continue;
      if (record.kind === "download") record.bytes = this.#had(record);
      if (record.own) void this.#openOwn(record);
      else if (record.state !== "paused") void this.#run(record);
    }
  }

  //? The server may have another port in this run, so nothing is asked before its address is known.
  async #openOwn(record: TransferRecord) {
    const origin = await this.#ctx.server?.startedAt;
    if (this.#closed || !origin || !this.#records.get(record.id) || record.end) return;
    this.#records.move(record, origin);
    if (record.state !== "paused") void this.#run(record);
  }

  /** The app quits: what is not done goes on at the next start. */
  close() {
    this.#closed = true;
    clearTimeout(this.#late);
    for (const running of this.#running.values()) running.abort();
    this.#running.clear();
  }

  async start(kind: TransferKind, args: unknown, ctx: DesktopContext): Promise<{ id: string }> {
    const plan = checkPlan(kind, args);
    checkScope(ctx.scope, plan.url, `${kind} ${kind === "download" ? "from" : "to"}`);
    const { path, exists } = await this.#place(plan.file);
    if (kind === "download" && exists && statSync(path).isDirectory())
      throw invalidArgs(`${plan.file.path} is a folder in ${plan.file.base}`);
    if (kind === "upload" && !(exists && statSync(path).isFile()))
      throw new AkanNativeError("NOT_FOUND", `${plan.file.path} is no file in ${plan.file.base}`);
    if (plan.parts && statSync(path).size > plan.parts.size * MAX_PARTS)
      throw invalidArgs(`parts of ${plan.parts.size} bytes make more than ${MAX_PARTS} parts of ${plan.file.path}`);
    const record = this.#records.add(plan, ctx.scope);
    if (new URL(plan.url).origin === ctx.server?.url) record.own = true;
    if (!plan.parts) await writeForm(record, this.#records.bodyOf(record), path);
    if (!this.#records.get(record.id)) {
      this.#records.dropBody(record);
      throw new AkanNativeError("CANCELLED", "who asked for it has signed out");
    }
    this.#records.save(record);
    void this.#run(record);
    return { id: record.id };
  }

  list(): Transfer[] {
    return this.#records
      .all()
      .filter((record) => !record.end || isLost(record))
      .map((record) => {
        const { id, kind, url, file, bytes, total } = record;
        return { id, kind, url, file, state: record.end ? "failed" : record.state, bytes, total };
      });
  }

  pause(args: unknown) {
    const record = this.#named(args);
    if (record.state === "paused") return;
    record.state = "paused";
    this.#stop(record);
    this.#records.save(record);
  }

  resume(args: unknown) {
    const record = this.#named(args);
    if (record.state !== "paused") return;
    record.state = "waiting";
    this.#records.save(record);
    void this.#run(record);
  }

  cancel(args: unknown) {
    const lost = this.#records.all().find((record) => record.id === checkObject(args).id && isLost(record));
    if (lost) return this.#records.forget(lost);
    const record = this.#named(args);
    this.#stop(record);
    this.#finish(record, { result: "cancelled" });
  }

  left() {
    return { transfer: this.#records.all().length };
  }

  /** No page is told of it: whom an end was for has left. */
  forget() {
    for (const record of this.#records.all()) {
      this.#stop(record);
      if (!record.end && record.forget) void this.#dropSource(record);
      this.#records.forget(record);
    }
  }

  /** Hands every kept end to the pages that listen. What no page took goes to the background page, or stays. */
  tell(emit: (end: TransferEnd) => number[] | void = (end) => this.#ctx.emit("end", end)) {
    clearTimeout(this.#late);
    for (const [record, end] of this.#ended()) if (emit(end)?.length) this.#records.forget(record);
    if (this.#ended().length && desktopBackgroundFor("transfer"))
      this.#late = setTimeout(() => this.#tellAway(), this.#options.pageStarts);
  }

  #ended() {
    return this.#records.all().flatMap((record) => {
      const { id, kind, url, file, end } = record;
      return end && !isLost(record) && !this.#handed.has(id)
        ? [[record, { id, kind, url, file, ...end }] as const]
        : [];
    });
  }

  #tellAway() {
    for (const [record, end] of this.#ended()) {
      this.#handed.add(record.id);
      void desktopBackgroundFor("transfer")
        ?.run({ kind: "transfer", data: { ...end } })
        .then((outcome) => {
          this.#handed.delete(record.id);
          if (outcome !== "failed") this.#records.forget(record);
        });
    }
  }

  #named(args: unknown): TransferRecord {
    const { id } = checkObject(args);
    const record = typeof id === "string" ? this.#records.get(id) : undefined;
    if (!record || record.end) throw new AkanNativeError("NOT_FOUND", `no transfer ${String(id)} is under way`);
    return record;
  }

  // The call's scope is about URLs; a path is kept inside its base by the folder alone.
  async #place({ base, path }: TransferRecord["file"]) {
    const ctx = Object.create(this.#ctx, { scope: { value: undefined } }) as DesktopContext;
    return await this.#paths.at(ctx, base, path.split("/")).target();
  }

  #had(record: TransferRecord) {
    const part = this.#records.bodyOf(record);
    return record.validator && existsSync(part) ? statSync(part).size : 0;
  }

  #stop(record: TransferRecord) {
    this.#running.get(record.id)?.abort();
    this.#running.delete(record.id);
  }

  async #dropSource(record: TransferRecord) {
    try {
      rmSync((await this.#place(record.file)).path, { force: true });
    } catch (error) {
      console.warn(`[akan-native] transfers: ${record.file.path} stays: ${errorMessage(error)}`);
    }
  }

  #finish(record: TransferRecord, end: Outcome) {
    record.end = end;
    this.#records.dropBody(record);
    if (record.forget) void this.#dropSource(record);
    if (record.forget && !isLost(record)) return this.#records.forget(record);
    this.#records.save(record);
    this.tell();
  }

  async #run(record: TransferRecord) {
    const running = new AbortController();
    const { signal } = running;
    this.#running.set(record.id, running);
    const began = () => this.#records.save(record);
    let told = 0;
    const moved = () => {
      if (signal.aborted) return; // paused while a chunk was on its way to the disk
      record.state = "running";
      const whole = record.bytes === record.total;
      if (!whole && Date.now() - told < PROGRESS_EVERY) return;
      told = Date.now();
      this.#ctx.emit("progress", { id: record.id, bytes: record.bytes, total: record.total });
    };
    for (let pause = this.#options.retryAfter; ; pause = Math.min(pause * 2, LONGEST_PAUSE)) {
      const before = record.bytes;
      try {
        const { path } = await this.#place(record.file);
        const disk = { part: this.#records.bodyOf(record), file: path };
        const end = await attempt(record, disk, { send: this.#options.send, signal, began, moved });
        if (signal.aborted) return;
        this.#running.delete(record.id);
        return this.#finish(record, end);
      } catch (error) {
        if (signal.aborted) return;
        if (Date.now() - record.created > PATIENCE) {
          this.#running.delete(record.id);
          return this.#finish(record, { result: "failed", error: errorMessage(error) });
        }
        if ((record.kind === "download" || record.parts) && record.bytes > before) pause = this.#options.retryAfter;
        record.state = "waiting";
        this.#records.save(record);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, pause);
          const stop = () => {
            clearTimeout(timer);
            resolve();
          };
          signal.addEventListener("abort", stop, { once: true });
        });
        if (signal.aborted) return;
      }
    }
  }
}
