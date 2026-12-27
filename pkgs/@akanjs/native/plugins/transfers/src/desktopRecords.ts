import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "../../../packages/core/src/errors.ts";
import type { CallScope } from "../../../packages/core/src/index.ts";
import { makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import type { TransferPlan } from "./common.ts";
import type { TransferEnd, TransferState } from "./index.ts";

export interface TransferRecord extends TransferPlan {
  id: string;
  created: number;
  scope?: CallScope;
  /** With the server the app carries, which may answer at another port in the next run of the app. */
  own?: boolean;
  state: TransferState;
  bytes: number;
  total: number | null;
  /** Parts that arrived. */
  sent: number;
  /** The ETag or date of the file a download began with: a server that has another one by now sends it all again. */
  validator: string | null;
  end: Pick<TransferEnd, "result" | "status" | "error" | "body"> | null;
}

/** Nobody waits for its end, but the person has to hear that it was refused. */
export const isLost = ({ forget, end }: TransferRecord) => forget && end?.result === "failed";

/** One file for each transfer, so that a write of one never tears another. */
export class DesktopRecords {
  readonly #dir: string;
  readonly #records = new Map<string, TransferRecord>();

  constructor(dir: string) {
    this.#dir = dir;
  }

  load(): TransferRecord[] {
    makePrivateDir(this.#dir);
    for (const name of readdirSync(this.#dir)) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      try {
        const record = JSON.parse(readFileSync(join(this.#dir, name), "utf8")) as TransferRecord;
        if (record.id !== id || !record.file || !record.created) throw new Error("it is no transfer");
        this.#records.set(id, record);
      } catch (error) {
        console.warn(`[akan-native] transfers: ${name} cannot be read and is dropped: ${errorMessage(error)}`);
        for (const file of [name, `${id}.part`]) rmSync(join(this.#dir, file), { force: true });
      }
    }
    return this.all();
  }

  add(plan: TransferPlan, scope: CallScope | undefined): TransferRecord {
    const record: TransferRecord = {
      ...plan,
      id: randomUUID(),
      created: Date.now(),
      ...(scope ? { scope } : {}),
      state: "waiting",
      bytes: 0,
      total: null,
      sent: 0,
      validator: null,
      end: null,
    };
    this.#records.set(record.id, record);
    return record;
  }

  get(id: string) {
    return this.#records.get(id);
  }

  all(): TransferRecord[] {
    return [...this.#records.values()].sort((a, b) => a.created - b.created);
  }

  save(record: TransferRecord): void {
    if (!this.#records.has(record.id)) return;
    const file = join(this.#dir, `${record.id}.json`);
    writeFileSync(`${file}.new`, JSON.stringify(record), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }

  /** The app's own server answers at `origin` now. */
  move(record: TransferRecord, origin: string): void {
    const before = new URL(record.url).origin;
    record.url = origin + record.url.slice(before.length);
    if (record.scope?.allow)
      record.scope.allow = record.scope.allow.map((entry) =>
        entry.url === before ? { ...entry, url: origin } : entry,
      );
    this.save(record);
  }

  /** The bytes of a download so far, or the body of an upload that is a form. */
  bodyOf(record: TransferRecord): string {
    return join(this.#dir, `${record.id}.part`);
  }

  dropBody(record: TransferRecord): void {
    rmSync(this.bodyOf(record), { force: true });
  }

  forget(record: TransferRecord): void {
    this.#records.delete(record.id);
    this.dropBody(record);
    const file = join(this.#dir, `${record.id}.json`);
    if (existsSync(file)) rmSync(file, { force: true });
  }
}
