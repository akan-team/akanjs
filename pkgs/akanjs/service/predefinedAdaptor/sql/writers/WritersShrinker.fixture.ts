import type { DrawnChange } from "../drawn/drawnCase.fixture";
import type { WritersCase, WriterStep } from "./writersCase.fixture";

const spare = ["after", "held", "mood", "by", "where", "batches", "fails", "isNewer"];

const without = <Item>(items: readonly Item[]): Item[][] => {
  const shorter: Item[][] = [];
  for (let size = items.length; size >= 1; size = Math.floor(size / 2))
    for (let at = 0; at < items.length; at += size) shorter.push(items.toSpliced(at, size));
  return shorter;
};
const eachOf = <Item>(items: readonly Item[], smaller: (item: Item) => Item[]): Item[][] =>
  items.flatMap((item, idx) => smaller(item).map((less) => items.with(idx, less)));
const withoutKeys = <Held extends object>(held: Held, keys: readonly string[]): Held[] =>
  keys
    .filter((key) => Object.hasOwn(held, key))
    .map((key) => Object.fromEntries(Object.entries(held).filter(([name]) => name !== key)) as Held);

/** Takes one thing after another away from a case, for as long as its writers go on leaving the same fault. */
export class WritersShrinker {
  readonly #fails: (drawn: WritersCase) => Promise<boolean>;
  readonly #isOver: () => boolean;

  constructor(fails: (drawn: WritersCase) => Promise<boolean>, isOver: () => boolean) {
    this.#fails = fails;
    this.#isOver = isOver;
  }

  async smallest(drawn: WritersCase): Promise<WritersCase> {
    for (const smaller of WritersShrinker.#cases(drawn)) {
      if (this.#isOver()) return drawn;
      if (await this.#fails(smaller)) return await this.smallest(smaller);
    }
    return drawn;
  }

  static *#cases(drawn: WritersCase): Generator<WritersCase> {
    const { rows, writers, live, pauses, hooks } = drawn;
    for (const less of without(writers)) if (less.length) yield { ...drawn, writers: less };
    for (const less of eachOf(writers, (writer) => without(writer.steps).map((steps) => ({ ...writer, steps }))))
      yield { ...drawn, writers: less };
    const used = JSON.stringify(writers);
    for (const name of Object.keys(rows))
      if (!used.includes(`"${name}"`))
        yield { ...drawn, rows: Object.fromEntries(Object.entries(rows).filter(([each]) => each !== name)) };
    if (drawn.indexed) yield { ...drawn, indexed: undefined };
    for (const less of without(live ?? [])) if (less.length) yield { ...drawn, live: less };
    for (const less of eachOf(live ?? [], without)) yield { ...drawn, live: less };
    for (const less of without(pauses)) if (less.length) yield { ...drawn, pauses: less };
    for (const less of without(hooks ?? [])) yield { ...drawn, hooks: less.length ? less : undefined };
    for (const less of eachOf(writers, (writer) =>
      eachOf(writer.steps, WritersShrinker.#steps).map((steps) => ({ ...writer, steps })),
    ))
      yield { ...drawn, writers: less };
    if (!live)
      for (const less of eachOf(writers, (writer) => (writer.server ? [{ ...writer, server: 0 as const }] : [])))
        yield { ...drawn, writers: less };
    for (const [name, doc] of Object.entries(rows))
      for (const less of withoutKeys(doc, Object.keys(doc))) yield { ...drawn, rows: { ...rows, [name]: less } };
  }

  static #steps(step: WriterStep): WriterStep[] {
    //? How a seat is taken has no way to be left out.
    const less = withoutKeys(step, step.do === "take" || step.do === "upsert" ? ["after"] : spare);
    if ("where" in step && step.where && step.where.length > 1)
      less.push(...without(step.where).map((where) => ({ ...step, where }) as WriterStep));
    if ("changes" in step)
      less.push(...without(step.changes as DrawnChange[]).map((changes) => ({ ...step, changes }) as WriterStep));
    if (step.do === "checkedSave" && step.tries > 1) less.push({ ...step, tries: 1 });
    if (step.do === "transaction") {
      less.push(...step.steps, ...without(step.steps).map((steps) => ({ ...step, steps })));
      less.push(...eachOf(step.steps, WritersShrinker.#steps).map((steps) => ({ ...step, steps })));
    }
    if (step.do === "bulkWrite") {
      less.push(...step.operations, ...without(step.operations).map((operations) => ({ ...step, operations })));
      less.push(
        ...eachOf(step.operations, (each) => WritersShrinker.#steps(each) as typeof step.operations).map(
          (operations) => ({ ...step, operations }),
        ),
      );
    }
    return less;
  }
}
