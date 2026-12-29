import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";

describe.if(ConformanceEnv.has("the extension of text search", "postgres"))("the extension of text search", () => {
  const name = ConformanceEnv.uniqueName("akan_ext").toLowerCase();
  let direct: SqlDriver;

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
    await direct.database.getConnection().execute(`CREATE DATABASE "${name}"`);
  });

  afterAll(async () => {
    await direct.database.getConnection().execute(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await direct.close();
  });

  const urlOf = (schema?: string) => {
    const url = new URL(ConformanceEnv.url("postgres") as string);
    url.pathname = `/${name}`;
    if (schema) url.searchParams.set("search_path", schema);
    return url.toString();
  };

  for (const [extension, tokenizer] of [
    ["unaccent", undefined],
    ["pg_trgm", "trigram"],
  ] as const)
    test(`${extension} is made once by apps that share a new database and start together`, async () => {
      const schemas = Array.from({ length: 8 }, (_, idx) => `app_${extension}_${idx}`);
      const maker = await direct.through(urlOf());
      for (const schema of schemas) await maker.database.getConnection().execute(`CREATE SCHEMA "${schema}"`);
      await maker.database.getConnection().execute(`DROP EXTENSION IF EXISTS ${extension} CASCADE`);
      const base = await direct.sibling(tokenizer ? { tokenizer } : {});
      const opened = await Promise.allSettled(schemas.map(async (schema) => await base.through(urlOf(schema))));
      const refusals = opened.flatMap((result) => (result.status === "rejected" ? [String(result.reason)] : []));
      const apps = opened.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      const made = await maker.database
        .getConnection()
        .prepare(`SELECT "extname" FROM pg_extension WHERE "extname" = $1`)
        .all(extension);
      for (const app of [...apps, base, maker]) await app.close();
      expect(refusals).toEqual([]);
      expect(made).toHaveLength(1);
    }, 30_000);
});
