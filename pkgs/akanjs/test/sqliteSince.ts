import { Database } from "bun:sqlite";

//? Bun on macOS runs the system's SQLite, 3.43 on macOS 15: it answers the same and plans some reads less well.
export const sqliteSince = (version: string) => {
  const db = new Database(":memory:");
  const row = db.query<{ version: string }, []>("SELECT sqlite_version() AS version").get();
  db.close();
  return !!row && Bun.semver.order(row.version, version) >= 0;
};
