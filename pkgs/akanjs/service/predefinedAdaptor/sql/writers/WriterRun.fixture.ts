import { AkanError } from "akanjs/base";
import type { DocumentQuery } from "akanjs/document";
import type { DrawnChange, DrawnCondition, Plain, PlainObject } from "../drawn/drawnCase.fixture";
import { DrawnModel } from "../drawn/DrawnModel.fixture";
import { DrawnQueries } from "../drawn/DrawnQueries.fixture";
import { ReferenceUpdate } from "../drawn/ReferenceUpdate.fixture";
import type { SqlDocumentStore } from "../SqlDocumentStore";
import type { DocumentRecord } from "../types";
import { MarkedWrites } from "./MarkedWrites.fixture";
import { type MarkedUpdate, type MarkedUpsert, type Seat, writerFields, type WriterStep } from "./writersCase.fixture";
import { type Landed, type UnmarkedWrite, WritersLedger } from "./WritersLedger.fixture";
import type { WriterServer } from "./WritersTable.fixture";

interface HeldDocument {
  doc: DocumentRecord;
  readAt: number;
}
type StepOf<Do extends WriterStep["do"]> = Extract<WriterStep, { do: Do }>;
/** An unmarked write, but for what is said of each: whose it is and when. */
type Unmarked = UnmarkedWrite extends infer Write
  ? Write extends UnmarkedWrite
    ? Omit<Write, "mark" | "writer" | "calledAt" | "answeredAt">
    : never
  : never;

class MeantToFail extends Error {}

const otherSeat: Record<Seat, Seat> = { left: "right", right: "left" };

export interface WriterRunOptions extends WriterServer {
  writer: number;
  ledger: WritersLedger;
  board: string;
  idOf: (row: string) => string;
}

/** One of the writers that meet: it takes its steps one after the other and notes what was answered. */
export class WriterRun {
  readonly #options: WriterRunOptions;
  readonly #store: SqlDocumentStore;
  readonly #ledger: WritersLedger;
  readonly #held = new Map<string, HeldDocument>();
  /** The save under way, for a refusal of it. */
  #saving: { row: string; readAt?: number; isOwn?: boolean } | null = null;

  constructor(options: WriterRunOptions) {
    this.#options = options;
    this.#store = options.store;
    this.#ledger = options.ledger;
  }

  /** The rows written whole under their own ids are on a board of their own, where no write by query finds them. */
  static registersOf(board: string) {
    return `${board} whole`;
  }

  static async turns(count: number) {
    for (let turn = 0; turn < count; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
  }

  async run(steps: WriterStep[]) {
    for (const [idx, step] of steps.entries()) {
      await WriterRun.turns(step.after ?? 0);
      await this.#take(step, `${this.#options.writer}.${idx}`);
    }
  }

  async #take(step: WriterStep, mark: string) {
    const landed = WritersLedger.nothing();
    try {
      if (step.do !== "transaction") await this.#do(step, mark, landed);
      else
        await this.#options.database.transaction(async () => {
          for (const [idx, each] of step.steps.entries()) {
            await WriterRun.turns(each.after ?? 0);
            await this.#do(each, `${mark}.${idx}`, landed);
          }
          if (step.fails) throw new MeantToFail();
        });
      this.#ledger.land(landed);
    } catch (error) {
      //? A document goes on with what a refused save or a rollback did not store, and would store it with its next.
      this.#held.clear();
      this.#note(error, mark, step);
    } finally {
      this.#saving = null;
    }
  }

  #note(error: unknown, mark: string, step: WriterStep) {
    const code = WriterRun.#codeOf(error);
    if (!code) throw error;
    const refusedAt = this.#ledger.tick();
    this.#ledger.refused.push({ code, mark, step, writer: this.#options.writer, refusedAt, ...this.#saving });
  }

  static #codeOf(error: unknown): string | null {
    if (error instanceof MeantToFail) return "meantToFail";
    const { code } = error as { code?: unknown };
    //? Postgres ends one of two transactions that wait for each other, and the error comes through as it is.
    if (code === "40P01") return "deadlock";
    if (error instanceof Error && error.message === "base.error.changedMeanwhile") return "changedMeanwhile";
    return AkanError.is(error, "duplicateKey", "documentNotFound") ? error.code : null;
  }

  async #do(step: WriterStep, mark: string, landed: Landed): Promise<void> {
    const [store, idOf] = [this.#store, this.#options.idOf];
    switch (step.do) {
      case "update":
      case "upsert": {
        const { matchedCount, modifiedCount, at } = await this.#timed(async () => await this.#byQuery(step, mark));
        landed.marked.push(this.#written(step, mark, at));
        landed.counts.push({ marks: [mark], rows: modifiedCount });
        if (step.do === "update" && matchedCount !== modifiedCount)
          throw new Error(`An update matched ${matchedCount} rows and changed ${modifiedCount}`);
        return;
      }
      case "updateMany": {
        const update = this.#updateOf(step.changes, mark);
        const { modifiedCount, at } = await this.#timed(() =>
          store.updateManyByQuery(this.#where(step.where), update, step.batches ? { batches: true } : {}),
        );
        const made = MarkedWrites.updating(step.where, step.changes, mark);
        landed.marked.push({ mark, writer: this.#options.writer, ...at, needs: "live", made });
        landed.counts.push({ marks: [mark], rows: modifiedCount });
        return;
      }
      case "bulkWrite": {
        const markOf = (idx: number) => `${mark}#${idx}`;
        const operations = step.operations.map((operation, idx) => ({
          updateOne: {
            filter: this.#filterOf(operation),
            update: this.#updateOf(operation.changes, markOf(idx)),
            upsert: operation.do === "upsert",
          },
        }));
        const { modifiedCount, at } = await this.#timed(() => store.bulkWrite(operations));
        landed.marked.push(...step.operations.map((operation, idx) => this.#written(operation, markOf(idx), at)));
        landed.counts.push({ marks: operations.map((_, idx) => markOf(idx)), rows: modifiedCount });
        return;
      }
      case "create": {
        const doc = { ...step.doc, board: this.#options.board, marks: [mark] };
        const { value, at } = await this.#timed(() => store.create({ ...doc, id: idOf(step.row) }));
        const made = MarkedWrites.creating(idOf(step.row), doc);
        landed.marked.push({ mark, writer: this.#options.writer, row: step.row, ...at, made, answer: plainOf(value) });
        landed.counts.push({ marks: [mark], rows: 1 });
        return;
      }
      case "change": {
        const { value, at } = await this.#timed(() =>
          store.change(idOf(step.row), (doc) => WriterRun.#edited(doc as DocumentRecord, step.changes, mark)),
        );
        return this.#saved(step, mark, at, value, landed);
      }
      case "checkedSave":
        return await this.#checkedSave(step, mark, landed);
      case "save":
        return await this.#save(step, mark, landed);
      case "take":
        return await this.#takeSeat(step, mark, landed);
      case "leave":
        return await this.#unmarked(landed, mark, async () => {
          await store.updateOneByQuery({ id: idOf(step.row) }, { [step.seat]: false });
          return { do: "seat", row: step.row, seat: step.seat, isTaken: false };
        });
      case "restore": {
        const query = { id: idOf(step.row), removedAt: { exists: true } } as DocumentQuery;
        const update = this.#updateOf([{ path: "removedAt", op: "is", value: null }], mark);
        const { modifiedCount, at } = await this.#timed(() =>
          store.updateOneByQuery(query, update, { withRemoved: true }),
        );
        const made = MarkedWrites.updating([], [{ path: "removedAt", op: "is", value: null }], mark);
        landed.marked.push({ mark, writer: this.#options.writer, row: step.row, ...at, needs: "removed", made });
        landed.counts.push({ marks: [mark], rows: modifiedCount });
        return;
      }
      case "remove":
        return await this.#unmarked(landed, mark, async () => {
          const query = { id: idOf(step.row) };
          if (step.by)
            return { do: "remove", row: step.row, rows: (await store.removeOneByQuery(query)).modifiedCount };
          this.#saving = { row: step.row };
          await store.remove(idOf(step.row));
          return { do: "remove", row: step.row, rows: 1 };
        });
      case "removeMany":
        return await this.#unmarked(landed, mark, async () => {
          const { modifiedCount } = await store.removeManyByQuery(this.#where(step.where));
          return { do: "remove", rows: modifiedCount };
        });
      case "purge":
        return await this.#unmarked(landed, mark, async () => {
          const rows = await store.purgeManyByQuery({ id: idOf(step.row) });
          return { do: "purge", row: step.row, rows };
        });
      case "upsertById":
        return await this.#unmarked(landed, mark, async () => await this.#register(step, mark));
      case "transaction":
        throw new Error("A drawn transaction holds no other");
    }
  }

  async #byQuery(step: MarkedUpdate | MarkedUpsert, mark: string) {
    const options = step.do === "upsert" ? { upsert: true } : {};
    return await this.#store.updateOneByQuery(this.#filterOf(step), this.#updateOf(step.changes, mark), options);
  }

  #written(step: MarkedUpdate | MarkedUpsert, mark: string, at: { calledAt: number; answeredAt: number }) {
    const isUpdate = step.do === "update";
    const made = isUpdate
      ? MarkedWrites.updating(step.where ?? [], step.changes, mark)
      : MarkedWrites.upserting(this.#options.board, step, mark);
    return {
      mark,
      writer: this.#options.writer,
      ...(isUpdate ? { row: step.row } : {}),
      ...at,
      needs: "live" as const,
      made,
    };
  }

  #filterOf(step: MarkedUpdate | MarkedUpsert): DocumentQuery {
    if (step.do === "upsert") return { board: this.#options.board, [step.by]: step.value };
    return DrawnQueries.objectOf(
      [{ path: "id", op: "is", value: this.#options.idOf(step.row) }, ...(step.where ?? [])],
      writerFields,
    );
  }

  #where(where: DrawnCondition[]): DocumentQuery {
    return DrawnQueries.objectOf([{ path: "board", op: "is", value: this.#options.board }, ...where], writerFields);
  }

  #updateOf(changes: DrawnChange[], mark: string) {
    return DrawnQueries.updateOf([...changes, MarkedWrites.marking(mark)], writerFields);
  }

  static #edited(doc: DocumentRecord, changes: DrawnChange[], mark: string) {
    const next = new ReferenceUpdate(writerFields, false).applied(plainOf(doc), changes);
    for (const [name] of changes.map(({ path }) => path.split(".")))
      doc[name] = DrawnModel.given(next[name], writerFields[name]);
    doc.level = Number(doc.level) + 1;
    (doc.marks as string[]).push(mark);
    return doc;
  }

  #saved(
    { row, changes }: StepOf<"change" | "checkedSave">,
    mark: string,
    at: { calledAt: number; answeredAt: number },
    doc: unknown,
    landed: Landed,
  ) {
    const made = MarkedWrites.changing(changes, mark);
    landed.marked.push({ mark, writer: this.#options.writer, row, ...at, needs: "live", made, answer: plainOf(doc) });
    landed.counts.push({ marks: [mark], rows: 1 });
  }

  async #pick(row: string, isHeld: boolean | undefined): Promise<HeldDocument> {
    const held = isHeld ? this.#held.get(row) : undefined;
    this.#saving = { row, readAt: held?.readAt };
    if (held) return held;
    const readAt = this.#ledger.tick();
    const doc: DocumentRecord = await this.#store.pickById(this.#options.idOf(row));
    this.#held.set(row, { doc, readAt });
    return { doc, readAt };
  }

  async #checkedSave(step: StepOf<"checkedSave">, mark: string, landed: Landed) {
    let { doc, readAt } = await this.#pick(step.row, step.held);
    for (let left = step.tries; ;) {
      const since = readAt;
      const isOwn = landed.marked.some(({ row, calledAt }) => calledAt > since && (row ?? step.row) === step.row);
      this.#saving = { row: step.row, readAt, isOwn };
      WriterRun.#edited(doc, step.changes, mark);
      const calledAt = this.#ledger.tick();
      try {
        const saved = await (doc as SavingDocument).save({ refuseOverwrite: true });
        const answeredAt = this.#ledger.tick();
        //? What it is compared with next is this save's row, which was stored after the call.
        this.#held.set(step.row, { doc, readAt: calledAt });
        return this.#saved(step, mark, { calledAt, answeredAt }, saved, landed);
      } catch (error) {
        if (WriterRun.#codeOf(error) !== "changedMeanwhile" || !--left) throw error;
        this.#note(error, mark, step);
        readAt = this.#ledger.tick();
        ({ doc } = { doc: (await (doc as SavingDocument).refresh()) as DocumentRecord });
      }
    }
  }

  async #save(step: StepOf<"save">, mark: string, landed: Landed) {
    const [mine, isMood] = [`mine${this.#options.writer}`, !!step.mood];
    const patch = { [mine]: mark, ...(isMood ? { mood: mark } : {}) };
    await this.#unmarked(landed, mark, async () => {
      if (step.by) {
        this.#saving = { row: step.row };
        await this.#store.update(this.#options.idOf(step.row), patch);
      } else {
        const { doc } = await this.#pick(step.row, step.held);
        await (Object.assign(doc, patch) as SavingDocument).save();
      }
      return { do: "save", row: step.row, isMood };
    });
  }

  /** Only while the other one is free, which each of the three ways has to hold to until its write. */
  async #takeSeat({ row, seat, by }: StepOf<"take">, mark: string, landed: Landed) {
    const other = otherSeat[seat];
    const id = this.#options.idOf(row);
    await this.#unmarked(landed, mark, async () => {
      if (by === "update") await this.#store.updateOneByQuery({ id, [other]: false }, { [seat]: true });
      else if (by === "change")
        await this.#store.change(id, (doc) =>
          Object.assign(doc as DocumentRecord, (doc as DocumentRecord)[other] ? {} : { [seat]: true }),
        );
      else {
        const { doc } = await this.#pick(row, false);
        this.#saving = { row };
        if (!doc[other])
          await (Object.assign(doc, { [seat]: true }) as SavingDocument).save({ refuseOverwrite: [other] });
      }
      return { do: "seat", row, seat, isTaken: true };
    });
  }

  async #register({ register, version, isNewer }: StepOf<"upsertById">, mark: string): Promise<Unmarked> {
    const { board, idOf } = this.#options;
    const data = { id: idOf(register), board: WriterRun.registersOf(board), version, word: mark, marks: [mark] };
    const said = { do: "register" as const, register, version, isNewer: !!isNewer };
    if (!isNewer) {
      await this.#store.upsertById(data);
      return { ...said, isWritten: true, isInsert: false };
    }
    const where = { version: { lt: version } } as DocumentQuery;
    const { modifiedCount, upsertedId } = (await this.#store.upsertById(data, { where })) as {
      modifiedCount: number;
      upsertedId: string | null;
    };
    return { ...said, isWritten: modifiedCount === 1, isInsert: upsertedId !== null };
  }

  async #unmarked(landed: Landed, mark: string, write: () => Promise<Unmarked>) {
    const calledAt = this.#ledger.tick();
    const written = await write();
    const span = { calledAt, answeredAt: this.#ledger.tick() };
    landed.unmarked.push({ ...written, ...span, mark, writer: this.#options.writer });
  }

  async #timed<Answer extends object>(call: () => Promise<Answer>) {
    const calledAt = this.#ledger.tick();
    const value = await call();
    return { ...value, value, at: { calledAt, answeredAt: this.#ledger.tick() } };
  }
}

type SavingDocument = DocumentRecord & {
  save: (options?: { refuseOverwrite?: true | string[] }) => Promise<DocumentRecord>;
  refresh: () => Promise<DocumentRecord>;
};

export const plainOf = (doc: unknown): PlainObject => {
  const row = JSON.parse(JSON.stringify(doc)) as PlainObject;
  return Object.fromEntries(Object.keys(writerFields).map((name) => [name, (row[name] ?? null) as Plain]));
};
