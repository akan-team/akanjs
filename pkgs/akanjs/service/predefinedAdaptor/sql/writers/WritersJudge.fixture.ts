import type { SqlDriverKind } from "../../../../test/conformance";
import type { DrawnCondition, Plain, PlainObject } from "../drawn/drawnCase.fixture";
import { ReferenceQuery } from "../drawn/ReferenceQuery.fixture";
import { type ReferenceRow, ReferenceValues } from "../drawn/ReferenceValues.fixture";
import { mostWriters, writerFields, type WritersCase, type WriterStep } from "./writersCase.fixture";
import type { MarkedWrite, Refused, UnmarkedWrite, WritersLedger } from "./WritersLedger.fixture";

export interface Fault {
  what: string;
  [said: string]: unknown;
}

type Landed<Write> = Write & { landedAt: number };
type UnmarkedOf<Do extends UnmarkedWrite["do"]> = Landed<Extract<UnmarkedWrite, { do: Do }>>;

export interface Judged {
  kind: SqlDriverKind;
  drawn: WritersCase;
  ledger: WritersLedger;
  /** The rows of the case as they were before the first write and are after the last, removed ones included. */
  before: ReferenceRow[];
  after: ReferenceRow[];
  idOf: (row: string) => string;
}

/** Fields that say nothing of the order they were written in: each is judged by a rule of its own. */
const unordered = new Set([
  "marks",
  "left",
  "right",
  "mood",
  "version",
  ...Array.from({ length: mostWriters }, (_, idx) => `mine${idx}`),
]);
const ordered = Object.keys(writerFields).filter((name) => !unordered.has(name));

/** What holds of the rows whichever write came first. */
export class WritersJudge {
  readonly #judged: Judged;
  readonly #before: Map<string, ReferenceRow>;
  readonly #after: Map<string, ReferenceRow>;
  readonly #registers: Set<string>;
  /** Where each mark is, by row and place. */
  readonly #places = new Map<string, { row: ReferenceRow; at: number }[]>();

  constructor(judged: Judged) {
    this.#judged = judged;
    this.#before = new Map(judged.before.map((row) => [row.id, row]));
    this.#after = new Map(judged.after.map((row) => [row.id, row]));
    this.#registers = new Set(this.#unmarked("register").map(({ register }) => judged.idOf(register)));
    for (const row of this.#rows())
      for (const [at, mark] of (row.doc.marks as string[]).entries())
        this.#places.set(mark, [...(this.#places.get(mark) ?? []), { row, at }]);
  }

  fault(): Fault | null {
    return (
      this.#traceFault() ??
      this.#countFault() ??
      this.#rowFault() ??
      this.#orderFault() ??
      this.#historyFault() ??
      this.#removalFault() ??
      this.#uniqueFault() ??
      this.#unorderedFault() ??
      this.#registerFault() ??
      this.#refusalFault()
    );
  }

  #rows() {
    return this.#judged.after.filter(({ id }) => !this.#registers.has(id));
  }

  #unmarked<Do extends UnmarkedWrite["do"]>(which: Do) {
    return this.#judged.ledger.unmarked.filter((write) => write.do === which) as UnmarkedOf<Do>[];
  }

  #traceFault(): Fault | null {
    for (const [mark, places] of this.#places) {
      const row = places[0]?.row;
      if (!this.#judged.ledger.marked.has(mark)) return { what: "a write that was refused left its trace", mark, row };
      if (new Set(places.map((place) => place.row.id)).size < places.length)
        return { what: "a row was written twice by one write", mark, row };
    }
    return null;
  }

  /** A purged row took its marks with it, so a write may have reached as many rows more. */
  #countFault(): Fault | null {
    const purged = this.#unmarked("purge").reduce((total, { rows }) => total + rows, 0);
    for (const { marks, rows } of this.#judged.ledger.counts) {
      const found = marks.reduce((total, mark) => total + (this.#places.get(mark)?.length ?? 0), 0);
      if (found > rows || found + purged * marks.length < rows)
        return { what: "a write answered another number of rows than it reached", marks, answered: rows, found };
    }
    return null;
  }

  #rowFault(): Fault | null {
    const purged = new Set(this.#unmarked("purge").flatMap(({ row, rows }) => (rows ? [this.#judged.idOf(row)] : [])));
    for (const id of purged) if (this.#after.has(id)) return { what: "a purged row is there", id };
    for (const row of this.#judged.before)
      if (!this.#after.has(row.id) && !purged.has(row.id)) return { what: "a row nobody purged is gone", row };
    return null;
  }

  /** One writer's writes stand in the order it made them, and one that was called after another's answer behind it. */
  #orderFault(): Fault | null {
    for (const row of this.#rows()) {
      const writes = this.#marksOf(row).flatMap((mark) => this.#judged.ledger.marked.get(mark) ?? []);
      for (const [idx, later] of writes.entries())
        for (const earlier of writes.slice(0, idx))
          if (later.answeredAt < earlier.calledAt)
            return {
              what: "a write came before one that was answered already",
              row,
              marks: [later.mark, earlier.mark],
            };
    }
    return null;
  }

  #marksOf(row: ReferenceRow) {
    return row.doc.marks as string[];
  }

  #historyFault(): Fault | null {
    for (const row of this.#rows()) {
      const isLivenessKnown = !this.#unmarked("remove").some(
        ({ rows, row: name }) => rows && (!name || this.#judged.idOf(name) === row.id),
      );
      let held = this.#before.get(row.id) ?? null;
      for (const mark of this.#marksOf(row)) {
        const write = this.#judged.ledger.marked.get(mark) as MarkedWrite;
        const fault = this.#writeFault(write, held, isLivenessKnown);
        if (typeof fault === "string") return { what: fault, mark, before: held, row };
        held = fault;
      }
      if (!held) return { what: "a row is there that nobody made", row };
      const other = this.#otherField(held.doc, row.doc);
      if (other)
        return { what: `another value is stored than the writes add up to, in ${other}`, expected: held.doc, row };
    }
    return null;
  }

  #writeFault(write: MarkedWrite, held: ReferenceRow | null, isLivenessKnown: boolean): ReferenceRow | string {
    if (held && isLivenessKnown && write.needs === "live" && held.removedAt !== null)
      return "a removed row was written";
    if (held && isLivenessKnown && write.needs === "removed" && held.removedAt === null)
      return "a live row was restored";
    const next = write.made(held);
    if (typeof next === "string") return next;
    if (!write.answer) return next;
    if (!ReferenceValues.isSame(write.answer.marks, next.doc.marks)) return "a save answered other marks than it left";
    const other = this.#otherField(write.answer, next.doc);
    return other ? `a save answered another value than it left, in ${other}` : next;
  }

  #otherField(one: PlainObject, other: PlainObject) {
    return ordered.find((name) => !ReferenceValues.isSame(one[name] ?? null, other[name] ?? null));
  }

  /** Each removal takes a live row and each restore a removed one, so what is left over is removed. */
  #removalFault(): Fault | null {
    if (this.#unmarked("purge").some(({ rows }) => rows)) return null;
    const steps = new Map(
      [...this.#judged.ledger.marked.values()].map((write) => [write.mark, write.needs === "removed" ? -1 : 0]),
    );
    for (const mark of WritersJudge.#marksRemoving(this.#judged.drawn)) steps.set(mark, 1);
    const flips = [...this.#places].reduce(
      (total, [mark, places]) => total + (steps.get(mark) ?? 0) * places.length,
      0,
    );
    const taken = this.#unmarked("remove").reduce((total, { rows }) => total + rows, 0);
    const removed = this.#rows().filter(({ removedAt }) => removedAt !== null).length;
    return removed === flips + taken
      ? null
      : {
          what: "another number of rows is removed than were taken and not restored",
          removed,
          answered: flips + taken,
        };
  }

  static #marksRemoving({ writers }: WritersCase) {
    const isRemoving = (step: WriterStep) =>
      "changes" in step && step.changes.some(({ path, value }) => path === "removedAt" && value !== null);
    const marksIn = (steps: WriterStep[], prefix: string): string[] =>
      steps.flatMap((step, idx) => {
        const mark = `${prefix}.${idx}`;
        if (step.do === "transaction") return marksIn(step.steps, mark);
        if (step.do !== "bulkWrite") return isRemoving(step) ? [mark] : [];
        return step.operations.flatMap((operation, at) => (isRemoving(operation) ? [`${mark}#${at}`] : []));
      });
    return writers.flatMap(({ steps }, writer) => marksIn(steps, `${writer}`));
  }

  #uniqueFault(): Fault | null {
    for (const field of ["key", "slot"] as const) {
      const live = this.#rows().filter((row) => row.removedAt === null && (row.doc[field] ?? null) !== null);
      const twice = live.find((row) => live.some((other) => other !== row && other.doc[field] === row.doc[field]));
      if (twice)
        return {
          what: field === "key" ? "two live rows hold one unique value" : "two upserts by one filter made a row each",
          rows: live.filter((row) => row.doc[field] === twice.doc[field]),
        };
    }
    return null;
  }

  #unorderedFault(): Fault | null {
    const saves = this.#unmarked("save");
    for (const row of this.#rows()) {
      if (row.doc.left && row.doc.right) return { what: "both seats of a row are taken", row };
      const own = saves.filter((save) => this.#judged.idOf(save.row) === row.id);
      for (const writer of Array.from({ length: mostWriters }).keys()) {
        const last = own.findLast((save) => save.writer === writer)?.mark ?? null;
        if ((row.doc[`mine${writer}`] ?? null) !== last)
          return { what: "a field only one writer has holds another value than its last save", writer, last, row };
      }
      const moods = own.filter(({ isMood }) => isMood);
      const last = WritersJudge.#lastOf(moods).map(({ mark }) => mark);
      if (!(last.length ? last : ["calm"]).includes(row.doc.mood as string))
        return { what: "a field holds a value that a later save had replaced", mood: row.doc.mood, last, row };
    }
    return null;
  }

  /** Those no other was called after: one of them has to be what is stored. */
  static #lastOf<Write extends { calledAt: number; landedAt: number }>(writes: Write[]): Write[] {
    return writes.filter((write) => !writes.some((other) => other.calledAt > write.landedAt));
  }

  #registerFault(): Fault | null {
    for (const id of this.#registers) {
      const writes = this.#unmarked("register").filter(({ register }) => this.#judged.idOf(register) === id);
      const written = writes.filter(({ isWritten }) => isWritten);
      const row = this.#after.get(id);
      const said = { row, writes };
      if (!row) return { what: "a row written under its own id is not there", ...said };
      const held = written.find(({ mark }) => mark === row.doc.word);
      if (!held || held.version !== row.doc.version || !ReferenceValues.isSame(row.doc.marks, [held.mark]))
        return { what: "a row written whole is not what one of its writes gave", ...said };
      if (!WritersJudge.#lastOf(written).includes(held))
        return { what: "a row holds what a later write under its id had replaced", ...said };
      if (writes.some(({ isNewer }) => !isNewer)) continue;
      const newest = Math.max(...writes.map(({ version }) => version));
      if (row.doc.version !== newest) return { what: "an older version was written over a newer one", ...said };
      if (written.filter(({ isInsert }) => isInsert).length !== 1)
        return { what: "more than one write under an id says that it made the row", ...said };
    }
    return null;
  }

  #refusalFault(): Fault | null {
    for (const refused of this.#judged.ledger.refused) {
      const isMet = this.#isMet(refused);
      if (!isMet) return { what: `a write was refused with ${refused.code} though none met it`, refused };
    }
    return null;
  }

  /** Whether what the app wrote runs in the step's transaction, which is then not run again for a deadlock. */
  static #runsOnce(step: WriterStep) {
    if (step.do === "bulkWrite") return step.operations.some((operation) => operation.do === "upsert");
    if (step.do === "take") return step.by === "change";
    return ["transaction", "upsert", "change"].includes(step.do);
  }

  /** Whether another write can be the reason for a refusal. */
  #isMet({ code, readAt, refusedAt, row, isOwn, step }: Refused): boolean {
    const { drawn, ledger, kind, idOf } = this.#judged;
    if (code === "meantToFail") return true;
    if (code === "databaseConflict") return kind === "postgres" && WritersJudge.#runsOnce(step);
    if (code === "duplicateKey") return JSON.stringify(drawn).split(`"key"`).length > 2;
    if (code === "documentNotFound") return WritersJudge.#mayRemove(drawn) || this.#isUnmade();
    if (code !== "changedMeanwhile") return false;
    if (!row || isOwn || readAt === undefined || !this.#after.has(idOf(row))) return true;
    return this.#marksOf(this.#after.get(idOf(row)) as ReferenceRow).some((mark) => {
      const write = ledger.marked.get(mark);
      return !!write && write.landedAt >= readAt && write.calledAt <= refusedAt;
    });
  }

  /** Whether a row was refused that the writer goes on to write. */
  #isUnmade() {
    return this.#judged.ledger.refused.some(({ step }) => JSON.stringify(step).includes(`"do":"create"`));
  }

  static #mayRemove(drawn: WritersCase) {
    return /"do":"(remove|removeMany|purge)"|"path":"removedAt"/.test(JSON.stringify(drawn));
  }

  /** The rows a query finds after the race, by the reference. */
  matching(where: DrawnCondition[]) {
    const query = new ReferenceQuery(writerFields);
    return this.#rows().filter((row) => row.removedAt === null && query.matches({ where }, row));
  }

  static readonly reads: DrawnCondition[][] = [
    [],
    ...["a", "b", "c"].map((tag): DrawnCondition[] => [{ path: "tags", op: "has", value: tag as Plain }]),
    [
      { path: "word", op: "is", value: "one" },
      { path: "count", op: "gte", value: 2 },
    ],
    ...["k1", "k2"].map((key): DrawnCondition[] => [{ path: "key", op: "is", value: key as Plain }]),
    [{ path: "slot", op: "is", value: "s1" }],
  ];
}
