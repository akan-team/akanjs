import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import { createDesktopSqlite } from "../src/desktop.ts";
import type { QueryResult, SqlBlob } from "../src/index.ts";
import vectors from "./vectors/statements.json";

interface Step {
  execute?: string;
  query?: string;
  params?: unknown[];
  gives?: unknown;
  count?: number;
  last?: unknown;
  bytes?: Record<string, number>;
  fails?: string;
  says?: string;
}

/** The desktop is one of the three paths; scripts/sqlite-vectors.ts runs the same steps on an Android device. */
const run = async (steps: Step[]) => {
  const dispatcher = createDispatcher([createDesktopSqlite()], {
    app: { id: "dev.test", name: "Test", version: "1.0.0", build: 1 },
    appDataDir: join(mkdtempSync(join(tmpdir(), "akan-native-sqlite-vectors-")), "data"),
    emit: () => {},
    registerFile: () => ({ url: "", mime: "", size: 0 }),
  });
  let id = 0;
  const send = (method: string, args: object) =>
    dispatcher.handle(JSON.stringify({ v: 1, id: ++id, plugin: "sqlite", method, args }));
  await send("open", { name: "v.db" });
  for (const { execute, query, params, gives, count, last, bytes, fails, says } of steps) {
    const sql = execute ?? query;
    const answer = await send(execute === undefined ? "query" : "execute", { db: "v.db", sql, params });
    if (!answer.ok) {
      expect({ sql, code: answer.error.code }).toEqual({ sql, code: fails as never });
      expect(answer.error.message).toContain(says ?? "");
      continue;
    }
    expect({ sql, fails }).toEqual({ sql, fails: undefined });
    const result = answer.result as QueryResult;
    if (gives && query) expect({ sql, result }).toEqual({ sql, result: gives as never });
    else if (gives) expect({ sql, result }).toMatchObject({ sql, result: gives as never });
    if (count !== undefined) expect([sql, result.rows.length, result.rows.at(-1)]).toEqual([sql, count, last as never]);
    if (bytes)
      for (const [column, length] of Object.entries(bytes)) {
        const blob = result.rows[0]?.[column] as SqlBlob | undefined;
        expect(Buffer.from(blob?.base64 ?? "", "base64").length).toBe(length);
      }
  }
};

describe("sqlite vectors on the desktop", () => {
  for (const { name, steps, engine } of vectors.cases as { name: string; steps: Step[]; engine?: string }[])
    test.skipIf(engine !== undefined)(name, () => run(steps));
});
