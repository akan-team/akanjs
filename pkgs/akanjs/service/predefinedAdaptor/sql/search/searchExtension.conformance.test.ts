import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";
import type { PostgresDatabase } from "../../database.adaptor";
import { DEFAULT_TOKENIZER, PostgresSearchEngine } from "../../searchIndex";

describe.if(ConformanceEnv.has("the extension of text search", "postgres"))("the extension of text search", () => {
  const databases: string[] = [];
  let direct: SqlDriver;

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
  });

  afterAll(async () => {
    for (const name of databases)
      await direct.database.getConnection().execute(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await direct.close();
  });

  /** A database with no extension, whose transactions are of `isolation`, and the URL of a schema in it. */
  const newDatabase = async (isolation: string) => {
    const name = ConformanceEnv.uniqueName("akan_ext").toLowerCase();
    databases.push(name);
    const connection = direct.database.getConnection();
    await connection.execute(`CREATE DATABASE "${name}" TEMPLATE template0`);
    await connection.execute(`ALTER DATABASE "${name}" SET default_transaction_isolation = '${isolation}'`);
    return (params: Record<string, string>) => {
      const url = new URL(ConformanceEnv.url("postgres") as string);
      url.pathname = `/${name}`;
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      return url.toString();
    };
  };

  for (const isolation of ["read committed", "repeatable read"])
    for (const tokenizer of [undefined, "trigram"])
      for (const prepare of ["true", "false"])
        test(`is made once by apps that start together: ${tokenizer ?? "words"}, ${isolation}, prepare=${prepare}`, async () => {
          const urlOf = await newDatabase(isolation);
          const schemas = Array.from({ length: 8 }, (_, idx) => `app_${idx}`);
          const { default: postgres } = await import("postgres");
          const admin = postgres(urlOf({}), { max: 1 });
          for (const schema of schemas) await admin.unsafe(`CREATE SCHEMA "${schema}"`);
          const like = tokenizer ? await direct.sibling({ tokenizer }) : direct;
          const opened = await Promise.allSettled(
            schemas.map(async (schema) => await like.through(urlOf({ search_path: schema, prepare }))),
          );
          for (const result of opened) if (result.status === "fulfilled") await result.value.close();
          const folded: unknown[] = [];
          for (const schema of tokenizer ? [] : schemas)
            folded.push(
              ...(await admin.unsafe(
                `SELECT to_tsvector('"${schema}"."akan_search"'::regconfig, 'café')::text AS "word"`,
              )),
            );
          await admin.end();
          if (like !== direct) await like.close();
          expect(opened.flatMap((result) => (result.status === "rejected" ? [String(result.reason)] : []))).toEqual([]);
          expect(folded).toEqual(tokenizer ? [] : schemas.map(() => ({ word: "'cafe':1" })));
        }, 30_000);

  test("a server that finds it dropped on its way does not build an index without it", async () => {
    const app = await direct.through((await newDatabase("read committed"))({}));
    const connection = app.database.getConnection();
    await connection.execute(`DROP EXTENSION unaccent CASCADE`);
    const engine = new PostgresSearchEngine(app.database as PostgresDatabase, {
      tokenizer: DEFAULT_TOKENIZER,
      schema: "public",
    });
    const refused = await engine.ensureSchema(false).then(
      () => null,
      (error: unknown) => String(error),
    );
    await engine.prepare();
    const { gained } = await engine.ensureSchema(false);
    await app.close();
    expect(refused).toContain("was dropped while this server started");
    expect(gained).toEqual([]);
  }, 30_000);
});
