import { appendFile, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { errorCodeOf } from "../../common/errorCodeOf";

export type LedgerState = "begun" | "whole" | "removing" | "gone";

/** Whole backups of an earlier life of this database, which nothing removes any more. */
export interface LeftBackups {
  place: string;
  ids: string[];
}

interface LineRecord {
  line: string;
  database: string;
  after: string | null;
}

interface CopyRecord {
  place: string;
  id: string;
  state: LedgerState;
}

//* Beside the database: the name of the folder its backups go to, and each copy it made there. A copy that is not in
//* it was made by another server, or after the moment this data was brought back from, and is not this one's to remove.
export class BackupLedger {
  static readonly suffix = ".backups.jsonl";
  static readonly #compactBytes = 1024 * 1024;
  /** What a line that was begun by this very call leaves behind. */
  left: LeftBackups[] = [];
  #hasLeft = false;

  private constructor(
    readonly file: string,
    readonly database: string,
    public line: string,
  ) {}

  static async open(main: string): Promise<BackupLedger> {
    const { file, database } = await BackupLedger.#at(main);
    const { lines } = await BackupLedger.#read(file);
    const known = BackupLedger.#lineOf(lines, database);
    const ledger = new BackupLedger(file, database, known ?? "");
    if (!known) await ledger.#begin(null);
    else await ledger.#compact();
    return ledger;
  }

  /** Before a restore: the data is another from here on, so its backups go to another folder. */
  static async leaveLine(main: string): Promise<LeftBackups[]> {
    const { file, database } = await BackupLedger.#at(main);
    const known = BackupLedger.#lineOf((await BackupLedger.#read(file)).lines, database);
    if (!known) return [];
    const ledger = new BackupLedger(file, database, known);
    await ledger.leave();
    return ledger.left;
  }

  /** The next backup goes to a folder of its own; the copies made so far stay for good. */
  async leave() {
    if (this.#hasLeft) return;
    this.#hasLeft = true;
    await this.#begin(this.line);
  }

  async note(place: string, id: string, state: LedgerState) {
    await this.#append({ place, id, state });
  }

  async copies(place: string): Promise<Map<string, LedgerState>> {
    return (await BackupLedger.#read(this.file)).copies.get(place) ?? new Map();
  }

  async newest(place: string): Promise<string | null> {
    return BackupLedger.#wholeOf(await this.copies(place)).at(-1) ?? null;
  }

  //? Two replicas may begin one at the same moment: the first in the file counts for both.
  async #begin(after: string | null) {
    const line = crypto.randomUUID().slice(0, 8);
    await this.#append({ line, database: this.database, after });
    const { lines, copies } = await BackupLedger.#read(this.file);
    this.line = BackupLedger.#lineOf(lines, this.database) ?? line;
    if (this.line !== line) return;
    this.left = [...copies]
      .map(([place, states]) => ({ place, ids: BackupLedger.#wholeOf(states) }))
      .filter(({ ids }) => ids.length);
  }

  //? A write that broke off has no line end, and must not take the next record with it.
  async #append(record: LineRecord | CopyRecord) {
    await appendFile(this.file, `\n${JSON.stringify(record)}\n`, { mode: 0o600 });
  }

  async #compact() {
    const { size } = await stat(this.file);
    if (size < BackupLedger.#compactBytes) return;
    const { lines, copies, count } = await BackupLedger.#read(this.file);
    const left = [...copies].flatMap(([place, states]) =>
      [...states].flatMap(([id, state]) => (state === "gone" ? [] : [{ place, id, state }])),
    );
    if (count < 2 * (lines.length + left.length)) return;
    const next = `${this.file}.${process.pid}.tmp`;
    await writeFile(next, [...lines, ...left].map((record) => `${JSON.stringify(record)}\n`).join(""), { mode: 0o600 });
    await rename(next, this.file);
  }

  static tellLeft({ place, ids }: LeftBackups) {
    return `this database was copied, moved or restored, so its backups go to a new folder; the ${ids.length} older at ${place} stay until somebody removes them`;
  }

  static #wholeOf(states: Map<string, LedgerState>) {
    return [...states].flatMap(([id, state]) => (state === "whole" ? [id] : [])).sort();
  }

  //? The path tells a copied folder from the first one. A volume keeps its path through a new container or release.
  static async #at(main: string) {
    //? A database that is gone, and about to be restored, still has its folder.
    const database = await realpath(main).catch(async () => {
      const dir = await realpath(path.dirname(main)).catch(() => path.resolve(path.dirname(main)));
      return path.join(dir, path.basename(main));
    });
    return { file: `${database}${BackupLedger.suffix}`, database };
  }

  static #lineOf(lines: LineRecord[], database: string) {
    const mine = lines.filter((record) => record.database === database);
    let current = mine.find((record) => record.after === null)?.line ?? null;
    for (let next = current; next;) {
      const after = current;
      next = mine.find((record) => record.after === after)?.line ?? null;
      current = next ?? current;
    }
    return current;
  }

  static async #read(file: string) {
    const text = await readFile(file, "utf8").catch((error: unknown) => {
      if (errorCodeOf(error) === "ENOENT") return "";
      throw error;
    });
    const lines: LineRecord[] = [];
    const copies = new Map<string, Map<string, LedgerState>>();
    let count = 0;
    for (const row of text.split("\n")) {
      const record = BackupLedger.#parsed(row);
      if (!record) continue;
      count += 1;
      if ("line" in record) lines.push(record);
      else {
        const states = copies.get(record.place) ?? new Map<string, LedgerState>();
        copies.set(record.place, states.set(record.id, record.state));
      }
    }
    return { lines, copies, count };
  }

  static #parsed(row: string): LineRecord | CopyRecord | null {
    if (!row) return null;
    try {
      return JSON.parse(row) as LineRecord | CopyRecord;
    } catch {
      return null;
    }
  }
}
