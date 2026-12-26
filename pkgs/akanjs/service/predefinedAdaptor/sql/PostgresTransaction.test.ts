import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DocumentSchema } from "akanjs/document";
import { DuplicateKeyError } from "../../duplicateKeyError";
import type { DeclaredIndexes } from "./DeclaredIndexes";
import { PostgresDialect } from "./dialect/postgres";
import { PostgresAkanClient } from "./driver/postgres";
import { PostgresTransaction } from "./PostgresTransaction";
import { QueryCompiler } from "./QueryCompiler";
import { RefusingPostgres } from "./refusingPostgres.fixture";
import type { TransactionContext } from "./types";
import { UniqueKeys } from "./UniqueKeys";

const taken = "someone@example.com";

describe("a duplicate inside a transaction of Postgres", () => {
  let server: RefusingPostgres;
  let unique: UniqueKeys;

  beforeEach(() => {
    server = new RefusingPostgres(taken);
    const declared = {
      read: async () => {
        //? Longer than the driver takes to roll back.
        await Bun.sleep(20);
        return [{ name: "account_email_unique", aside: "", props: { columns: [{ path: "email" }] } }];
      },
    } as unknown as DeclaredIndexes;
    const dialect = new PostgresDialect();
    const compiler = new QueryCompiler({}, dialect, "account", () => null);
    unique = new UniqueKeys({ table: "account", schema: new DocumentSchema(), dialect, declared, compiler });
  });
  afterEach(async () => {
    await server.close();
  });

  const transaction = async (work: (insert: (email: string) => Promise<unknown>) => Promise<unknown>) => {
    const context: TransactionContext = { afterCommit: [] };
    const settled = await PostgresTransaction.run(server.pool, context, async (session) => {
      const client = new PostgresAkanClient({ session, transaction: context });
      const insert = client.prepare(`INSERT INTO "account" ("email") VALUES (?)`);
      return await work(async (email) => await unique.guard(async () => await insert.run(email)));
    }).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    expect(context.closed).toBe(true);
    return settled;
  };
  const ignored = () => undefined;

  const works: [name: string, work: Parameters<typeof transaction>[0]][] = [
    ["not caught", async (insert) => await insert(taken)],
    ["caught", async (insert) => await insert(taken).catch(ignored)],
    [
      "caught, before a write that fails for it",
      async (insert) => {
        await insert(taken).catch(ignored);
        await insert("other@example.com");
      },
    ],
    [
      "caught, as is the write that fails for it",
      async (insert) => {
        await insert(taken).catch(ignored);
        await insert("other@example.com").catch(ignored);
      },
    ],
    ["beside a write sent with it", async (insert) => await Promise.all([taken, "other@example.com"].map(insert))],
  ];
  test.each(works)("leaves it by the name of the field: %s", async (_name, work) => {
    const { error } = (await transaction(work)) as { error: unknown };
    expect(error).toBeInstanceOf(DuplicateKeyError);
    expect(error).toMatchObject({ model: "account", index: "account_email_unique", fields: ["email"] });
    expect(Bun.inspect(error)).not.toContain(taken);
    expect(server.asked.at(-1)).toBe("rollback");
  });

  test("another error thrown for it is the one that leaves, and a transaction after it commits", async () => {
    const own = new RangeError("taken");
    const thrown = await transaction(
      async (insert) =>
        await insert(taken).catch(() => {
          throw own;
        }),
    );
    expect(thrown).toEqual({ error: own });
    expect(await transaction(async (insert) => await insert("other@example.com"))).toHaveProperty("value");
    expect(server.asked).toEqual(["begin", "insert", "rollback", "begin", "insert", "commit"]);
  });
});
