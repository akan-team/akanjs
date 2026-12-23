import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriverKind } from "../../test/conformance";
import { openStatementModel, type StatementModel } from "../metrics/statementModel.fixture";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`find in batches (${kind})`, () => {
    let model: StatementModel;
    const batchesOf = async (read: AsyncGenerator<{ id: string }[]>) => {
      const batches: string[][] = [];
      for await (const batch of read) batches.push(batch.map(({ id }) => id));
      return batches;
    };

    beforeAll(async () => {
      model = await openStatementModel(kind, 23);
    });
    afterAll(async () => {
      await model.driver.close();
    });

    test("answers the rows of the same find, in its order, a batch at a time", async () => {
      const { Memo } = model;
      for (const find of [
        () => Memo.find({} as never),
        () => Memo.find({} as never).sort({ createdAt: 1 }),
        () =>
          Memo.find({} as never)
            .sort({ id: -1 })
            .skip(3)
            .limit(12),
        () => Memo.find({ id: "nowhere" } as never),
      ]) {
        const whole = ((await find()) as { id: string }[]).map(({ id }) => id);
        const batches = await batchesOf(find().batches(5) as never);
        expect(batches.flat()).toEqual(whole);
        expect(batches.map(({ length }) => length)).toEqual(
          Array.from({ length: Math.ceil(whole.length / 5) }, (_, idx) => Math.min(5, whole.length - idx * 5)),
        );
      }
    });

    test("lets what was waiting run before each batch", async () => {
      const seen: string[] = [];
      const wait = () => setImmediate(() => seen.push("other work"));
      wait();
      for await (const batch of model.Memo.find({} as never).batches(10)) {
        seen.push(`${batch.length} rows`);
        wait();
      }
      expect(seen).toEqual(["other work", "10 rows", "other work", "10 rows", "other work", "3 rows"]);
    });

    test("leaves out a row removed since it started, and one made since", async () => {
      const { Memo } = model;
      const read = Memo.find({} as never)
        .sort({ id: 1 })
        .batches(10) as AsyncGenerator<{ id: string }[]>;
      const started = ((await Memo.find({} as never).sort({ id: 1 })) as { id: string }[]).map(({ id }) => id);
      const first = (await read.next()).value as { id: string }[];
      await Memo.removeById(started[12]);
      await Memo.upsertById({ ...({ email: "new@example.com" } as object), id: "f".repeat(24) } as never);
      const rest = (await batchesOf(read)).flat();
      expect([...first.map(({ id }) => id), ...rest]).toEqual(started.filter((id) => id !== started[12]));
    });

    test("refuses a size no batch can have", () => {
      for (const size of [0, -1, 2.5, 5001, Number.NaN])
        expect(() => model.Memo.find({} as never).batches(size)).toThrow("rows at a time");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("find in batches")) describeDriver(kind);
