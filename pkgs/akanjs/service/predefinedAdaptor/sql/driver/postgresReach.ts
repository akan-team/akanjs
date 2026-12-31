import type { Sql } from "postgres";
import { PostgresFailure } from "./postgresFailure";
import type { PostgresBackend } from "./postgresLine";
import type { PostgresPool } from "./postgresPool";

interface Answer {
  schema: string | null;
  pid: number;
}

type Convert = ((value: unknown) => unknown) & { array?: boolean };

/** What the first connection tells of the Postgres it reached. */
export class PostgresReach {
  /** `pooled`: what logged the connection in is not the process that answers on it, so a pooler is in between. */
  static async of(pool: PostgresPool) {
    let address = "";
    try {
      return await pool.run(async (sql) => {
        address = `${sql.options.host}:${sql.options.port}`;
        const rows = await sql.unsafe<Answer[]>(`SELECT current_schema() AS "schema", pg_backend_pid() AS "pid"`);
        const [{ schema, pid }] = rows as unknown as [Answer];
        const told = (rows as { state?: PostgresBackend }).state?.pid;
        return { schema, pooled: !!told && told !== pid, arrays: PostgresReach.#arraysOf(sql) };
      });
    } catch (error) {
      throw PostgresFailure.atStart(error, address);
    }
  }

  //? postgres.js asks for these on every connection it opens, and one that ends while it asks rejects a promise nobody
  //? holds, which ends the process. The ones opened later are told instead.
  static #arraysOf(sql: Sql) {
    const { parsers, serializers } = sql.options as Record<"parsers" | "serializers", Record<string, Convert>>;
    return Object.fromEntries(
      Object.entries(parsers)
        .filter(([, parse]) => parse.array)
        .map(([oid, parse]) => [
          `array${oid}`,
          { to: Number(oid), from: [Number(oid)], parse, serialize: serializers[oid] },
        ]),
    );
  }
}
