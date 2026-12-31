import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { createDocumentId, createDocumentUpdateHelper } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { until } from "../../../test/until";
import { Dice } from "./drawn/Dice.fixture";
import type { DrawnFields } from "./drawn/drawnCase.fixture";
import { DrawnModel } from "./drawn/DrawnModel.fixture";
import { DrawnSeed } from "./drawn/DrawnSeed.fixture";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentRecord } from "./types";

type Write = { do: "save" | "update" | "remove" | "create" | "log"; row: string; after: number; inner?: true };
interface Walk {
  /** Each is asked at once with those beside it, and awaited before the next. */
  groups: Write[][];
  end: "commit" | "throw" | "throwBeside" | "duplicate";
  /** After how many turns of the event loop the refusal comes, while the last group is still under way. */
  refusedAfter: number;
}
interface StoredWalkRow {
  id: string;
  word: string;
  marks: string[];
  removedAt: unknown;
}
interface SavingDocument {
  save: () => Promise<unknown>;
}

const u = createDocumentUpdateHelper();

class CardRefused extends Error {}

const fields: DrawnFields = {
  walk: { kind: "String" },
  key: { kind: "String", optional: true },
  word: { kind: "String", default: "before" },
  marks: { kind: "String", many: "list" },
};

const turns = async (count: number) => {
  for (let turn = 0; turn < count; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
};

class WalkDrawer {
  readonly #dice: Dice;
  constructor(seed: number) {
    this.#dice = new Dice(seed);
  }

  walk(): Walk {
    const dice = this.#dice;
    const rows = Array.from({ length: 260 }, (_, idx) => `row${idx}`);
    const groups = Array.from({ length: 1 + dice.upTo(4) }, () => {
      const size = dice.weighed([
        [5, 1 + dice.upTo(6)],
        [2, 99 + dice.upTo(3)],
        [1, 100 + dice.upTo(130)],
      ] as const);
      const isLate = dice.isIn(1, 3);
      return Array.from({ length: size }, (): Write => {
        const drawn = dice.weighed([
          [4, "save"],
          [3, "update"],
          [1, "remove"],
          [2, "create"],
          [3, "log"],
        ] as const);
        const row = drawn === "log" ? undefined : rows.splice(dice.upTo(rows.length), 1)[0];
        if (!row) return { do: "log", row: "log", after: 0 };
        return {
          ...{ do: drawn, row, after: isLate ? dice.upTo(4) : 0 },
          ...(dice.isIn(1, 12) ? { inner: true } : {}),
        };
      });
    });
    const end = dice.weighed([
      [3, "commit"],
      [1, "throw"],
      [4, "throwBeside"],
      [2, "duplicate"],
    ] as const);
    return { groups, end, refusedAfter: dice.upTo(12) };
  }
}

class WalkRun {
  readonly #name = createDocumentId(Date.now());
  readonly #ids = new Map<string, string>();
  readonly #store: SqlDocumentStore;
  readonly #driver: SqlDriver;
  readonly #walk: Walk;

  constructor(driver: SqlDriver, store: SqlDocumentStore, walk: Walk) {
    [this.#driver, this.#store, this.#walk] = [driver, store, walk];
  }

  get #writes() {
    return this.#walk.groups.flat();
  }

  #idOf(row: string) {
    const id = this.#ids.get(row) ?? createDocumentId(Date.now());
    this.#ids.set(row, id);
    return id;
  }

  async #prepare() {
    const rows = [
      ...new Set(["log", "taken", ...this.#writes.filter((write) => write.do !== "create").map((w) => w.row)]),
    ];
    await this.#store.createMany(
      rows.map((row) => ({
        id: this.#idOf(row),
        walk: this.#name,
        key: row === "taken" ? `${this.#name} taken` : null,
      })),
    );
  }

  async #state() {
    const docs = await this.#store.find({ walk: this.#name } as never, { withRemoved: true } as never);
    const nameOf = new Map([...this.#ids].map(([row, id]) => [id, row]));
    return Object.fromEntries(
      docs
        .map((doc) => {
          const { id, word, marks, removedAt } = doc as unknown as StoredWalkRow;
          return [nameOf.get(id) ?? id, `${word}${removedAt ? " removed" : ""} ${marks.join(",")}`] as const;
        })
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }

  #wanted(before: Record<string, string>, isStored: boolean) {
    if (!isStored) return before;
    const after = { ...before };
    const log: string[] = [];
    for (const [idx, write] of this.#writes.entries()) {
      if (write.do === "log") log.push(`${idx}`);
      else after[write.row] = write.do === "remove" ? "before removed " : "after ";
    }
    after.log = `before ${log.join(",")}`;
    return Object.fromEntries(Object.entries(after).sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  async #do(write: Write, idx: number): Promise<void> {
    await (write.after ? turns(write.after) : undefined);
    if (write.inner) return await this.#driver.database.transaction(async () => await this.#take(write, idx));
    await this.#take(write, idx);
  }

  async #take({ do: does, row }: Write, idx: number) {
    const id = this.#idOf(row);
    if (does === "save") {
      const doc: DocumentRecord = await this.#store.pickById(id);
      await (Object.assign(doc, { word: "after" }) as unknown as SavingDocument).save();
    } else if (does === "update") await this.#store.updateOneByQuery({ id }, { word: "after" });
    else if (does === "remove") await this.#store.remove(id);
    else if (does === "create") await this.#store.create({ id, walk: this.#name, word: "after" });
    else await this.#store.updateOneByQuery({ id }, { marks: u.push(`${idx}`) });
  }

  async #refuse() {
    if (this.#walk.end !== "throw") await turns(this.#walk.refusedAfter);
    if (this.#walk.end === "duplicate")
      return void (await this.#store.create({ walk: this.#name, key: `${this.#name} taken` }));
    throw new CardRefused();
  }

  async fault(settled: (state: () => Promise<unknown>) => Promise<unknown>): Promise<string | null> {
    await this.#prepare();
    const before = await this.#state();
    const { groups, end } = this.#walk;
    const outside = this.#store.updateOneByQuery({ id: this.#idOf("taken") }, { word: "outside" });
    before.taken = "outside ";
    let at = 0;
    const failure = await this.#driver.database
      .transaction(async () => {
        for (const [turn, group] of groups.entries()) {
          const from = at;
          at += group.length;
          const asked = group.map(async (write, idx) => this.#do(write, from + idx));
          const isLast = turn === groups.length - 1;
          await Promise.all(
            isLast && (end === "throwBeside" || end === "duplicate") ? [...asked, this.#refuse()] : asked,
          );
        }
        if (end === "throw") await this.#refuse();
      })
      .then(
        () => null,
        (error: unknown) => error,
      );
    await outside;
    const isMeant =
      end === "commit"
        ? failure === null
        : end === "duplicate"
          ? AkanError.is(failure, "duplicateKey")
          : failure instanceof CardRefused;
    if (!isMeant) return `ended with ${String(failure)}`;
    await settled(async () => await this.#state());
    const [state, wanted] = [await this.#state(), this.#wanted(before, end === "commit")];
    const parted = [...new Set([...Object.keys(state), ...Object.keys(wanted)])].filter(
      (row) => state[row] !== wanted[row],
    );
    if (!parted.length) return null;
    const said = parted.slice(0, 3).map((row) => `${row} is "${state[row]}", not "${wanted[row]}"`.slice(0, 200));
    return `${parted.length} rows differ after "${end}": ${said.join("; ")}`;
  }
}

const describeDriver = (kind: SqlDriverKind) => {
  describe(`transactions whose writes go side by side (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      ({ store } = await new DrawnModel({
        fields,
        indexes: [{ fields: { key: 1 }, unique: true, where: [{ path: "removedAt", op: "empty" }] }],
        sorts: [],
        insight: [],
        steps: [],
      }).open(driver));
    });
    afterAll(async () => {
      await store.close();
      await driver.close();
    });

    for (const seeds of DrawnSeed.groups(kind === "sqlite" ? "1-120" : "1-60", 30))
      test(`store all of it or nothing, for seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
        const parted: string[] = [];
        for (let at = 0; at < seeds.length; at += 3)
          await Promise.all(
            seeds.slice(at, at + 3).map(async (seed) => {
              const run = new WalkRun(driver, store, new WalkDrawer(seed).walk());
              const fault = await run.fault(async (state) => {
                let last = "";
                await until(async () => {
                  const now = JSON.stringify(await state());
                  const isSame = now === last;
                  last = now;
                  return isSame;
                });
                await turns(20);
              });
              if (fault) parted.push(`seed ${seed}: ${fault}`);
            }),
          );
        expect(parted).toEqual([]);
      }, 300_000);
  });
};

for (const kind of ConformanceEnv.sqlDrivers("transaction walk")) describeDriver(kind);
