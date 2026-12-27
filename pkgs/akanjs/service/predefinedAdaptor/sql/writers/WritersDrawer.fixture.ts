import { Dice } from "../drawn/Dice.fixture";
import type { DrawnChange, DrawnCondition, PlainObject } from "../drawn/drawnCase.fixture";
import {
  type MarkedUpdate,
  type MarkedUpsert,
  mostWriters,
  type Seat,
  type Writer,
  type WritersCase,
  type WriterStep,
} from "./writersCase.fixture";

const words = ["none", "one", "two"];
const tags = ["a", "b", "c"];
const keys = ["k1", "k2", "k3"];
const seats: Seat[] = ["left", "right"];

type Maker = readonly [weight: number, make: () => WriterStep];

/** Draws a few rows and the writers that meet on them, from one number. */
export class WritersDrawer {
  readonly #dice: Dice;
  readonly #isLive: boolean;
  readonly #rows: string[];
  #writer = 0;
  #made: string[] = [];

  constructor(seed: number) {
    this.#dice = new Dice(seed);
    this.#isLive = this.#dice.isIn(1, 4);
    this.#rows = Array.from({ length: this.#isLive ? 2 : 1 + this.#dice.upTo(3) }, (_, idx) => `r${idx}`);
  }

  case(): WritersCase {
    const dice = this.#dice;
    const rows = Object.fromEntries(this.#rows.map((name, idx) => [name, this.#document(keys[idx])]));
    const writers = Array.from({ length: 2 + dice.upTo(mostWriters - 1) }, (_, idx) => this.#drawWriter(idx));
    return {
      rows,
      ...(dice.isIn(1, 2) ? { indexed: true as const } : {}),
      writers,
      ...(this.#isLive ? { live: Array.from({ length: 1 + dice.upTo(3) }, () => this.#list(writers)) } : {}),
      pauses: dice.some([0, 0, 1, 2, 5], 1, 6),
      ...(this.#isLive ? { hooks: dice.some([0, 0, 1, 5, 30], 1, 6) } : {}),
    };
  }

  #drawWriter(idx: number): Writer {
    this.#writer = idx;
    const server = this.#dice.of([0, 1] as const);
    this.#made = [];
    const steps = Array.from({ length: 1 + this.#dice.upTo(5) }, () => this.#step(true));
    return { server, steps };
  }

  #document(key: string | undefined): PlainObject {
    const dice = this.#dice;
    return {
      count: dice.upTo(4),
      word: dice.of(words),
      tags: dice.pick(tags, 0, 2),
      ...(key && dice.isIn(2, 3) ? { key } : {}),
    };
  }

  #row() {
    return this.#dice.of([...this.#rows, ...this.#rows, ...this.#made]);
  }

  #step(isOuter: boolean): WriterStep {
    const dice = this.#dice;
    const documents: Maker[] = [
      [4, () => ({ do: "change", row: this.#row(), changes: this.#changes(1) })],
      [4, () => this.#checkedSave()],
      [4, () => this.#save()],
      [1, () => this.#create()],
      [1, () => ({ do: "remove", row: this.#row() })],
    ];
    const queries: Maker[] = [
      [6, () => this.#update()],
      [3, () => this.#upsert()],
      [
        2,
        () => ({ do: "updateMany", where: this.#conditions(), changes: this.#changes(1), ...this.#batches(isOuter) }),
      ],
      [2, () => ({ do: "bulkWrite", operations: this.#several(1, 3, () => this.#either()) })],
      [
        2,
        () => ({
          do: "take",
          row: this.#row(),
          seat: dice.of(seats),
          by: dice.of(["change", "checkedSave", "update"]),
        }),
      ],
      [1, () => ({ do: "leave", row: this.#row(), seat: dice.of(seats) })],
      [1, () => ({ do: "remove", row: this.#row(), by: "query" })],
      [1, () => ({ do: "removeMany", where: this.#conditions() })],
      [2, () => ({ do: "restore", row: this.#row() })],
      [1, () => (dice.isIn(1, 3) ? { do: "purge", row: this.#row() } : this.#update())],
      [2, () => this.#register()],
    ];
    const together: Maker[] = isOuter ? [[4, () => this.#transaction()]] : [];
    const step = dice.weighed([...documents, ...(this.#isLive ? [] : queries), ...together])();
    const after = dice.of([0, 0, 0, 1, 3]);
    return after ? { ...step, after } : step;
  }

  #several<Item>(least: number, most: number, make: () => Item) {
    return Array.from({ length: least + this.#dice.upTo(most - least + 1) }, make);
  }

  #transaction(): WriterStep {
    const steps = this.#several(1, 3, () => this.#step(false));
    return { do: "transaction", steps, ...(this.#dice.isIn(1, 4) ? { fails: true as const } : {}) };
  }

  #checkedSave(): WriterStep {
    const dice = this.#dice;
    const held = dice.isIn(1, 3) ? { held: true as const } : {};
    return { do: "checkedSave", row: this.#row(), changes: this.#changes(0), tries: dice.of([1, 1, 3]), ...held };
  }

  #save(): WriterStep {
    const dice = this.#dice;
    return {
      do: "save",
      row: this.#row(),
      ...(dice.isIn(1, 2) ? { mood: true as const } : {}),
      ...(dice.isIn(1, 3) ? { held: true as const } : dice.isIn(1, 3) ? { by: "update" as const } : {}),
    };
  }

  #create(): WriterStep {
    const row = `w${this.#writer}n${this.#made.length}`;
    this.#made.push(row);
    return { do: "create", row, doc: this.#document(this.#isLive ? undefined : this.#dice.of(keys)) };
  }

  #register(): WriterStep {
    const dice = this.#dice;
    const isNewer = dice.isIn(3, 4) ? { isNewer: true as const } : {};
    return { do: "upsertById", register: dice.of(["g0", "g1"]), version: 1 + dice.upTo(6), ...isNewer };
  }

  #batches(isOuter: boolean) {
    return isOuter && this.#dice.isIn(1, 3) ? { batches: true as const } : {};
  }

  #either(): MarkedUpdate | MarkedUpsert {
    return this.#dice.isIn(1, 3) ? this.#upsert() : this.#update();
  }

  #update(): MarkedUpdate {
    const dice = this.#dice;
    const changes = this.#changes(1);
    if (dice.isIn(1, 5)) changes.push({ path: "key", op: "is", value: dice.of(keys) });
    if (dice.isIn(1, 12)) changes.push({ path: "removedAt", op: "is", value: 1.7e12 });
    return { do: "update", row: this.#row(), ...(dice.isIn(1, 2) ? { where: this.#conditions() } : {}), changes };
  }

  #upsert(): MarkedUpsert {
    const dice = this.#dice;
    const by = dice.of(["key", "slot"] as const);
    return { do: "upsert", by, value: dice.of(by === "key" ? keys : ["s1", "s2"]), changes: this.#changes(0) };
  }

  #conditions(): DrawnCondition[] {
    const dice = this.#dice;
    return dice.pick<DrawnCondition>(
      [
        { path: "count", op: dice.of(["gte", "lt"]), value: dice.upTo(5) },
        { path: "word", op: "is", value: dice.of(words) },
        { path: "tags", op: dice.of(["has", "is"]), value: dice.of(tags) },
      ],
      1,
      2,
    );
  }

  /** Those whose result hangs on the order they are made in among them, which `marks` has to tell. */
  #changes(least: number): DrawnChange[] {
    const dice = this.#dice;
    const count: DrawnChange[] = [
      { path: "count", op: "inc", value: 1 + dice.upTo(3) },
      { path: "count", op: "inc", value: -1 },
      { path: "count", op: "mul", value: 2 },
      { path: "count", op: "max", value: dice.upTo(9) },
      { path: "count", op: "min", value: dice.upTo(4) },
    ];
    const inner: DrawnChange[] = [
      { path: "inner.hits", op: "inc", value: 1 },
      { path: "inner.notes", op: "push", value: dice.of(tags) },
      { path: "inner.notes", op: "pull", value: dice.of(tags) },
    ];
    return dice.pick<DrawnChange>(
      [
        dice.of(count),
        { path: "word", op: dice.of(["is", "set"]), value: dice.of(words) },
        { path: "tags", op: dice.of(["push", "addToSet", "pull"]), value: dice.of(tags) },
        dice.of(inner),
      ],
      least,
      3,
    );
  }

  #list(writers: Writer[]): DrawnCondition[] {
    const dice = this.#dice;
    const moods = writers.flatMap(({ steps }, writer) => steps.map((_, idx) => `${writer}.${idx}`));
    return dice.weighed<DrawnCondition[]>([
      [1, []],
      [3, this.#conditions()],
      [2, [{ path: "mood", op: "oneOf", value: ["calm", ...dice.pick(moods, 0, 3)] }]],
    ]);
  }
}
