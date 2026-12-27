import { writeSync } from "node:fs";
import { SolidDatabase } from "../solidDatabase";
import { getSolidConfig } from "../solidSqlite";

/** Writes rows without a pause until it is killed, and says each one that was answered. */
const [filePath, from] = process.argv.slice(2);
const file = await SolidDatabase.open(getSolidConfig({ solid: { filePath } }), [
  `CREATE TABLE IF NOT EXISTS "probe" ("n" INTEGER PRIMARY KEY, "title" TEXT NOT NULL)`,
]);
for (let n = Number(from); ; n++) {
  await file.write((db) => db.query(`INSERT INTO "probe" VALUES (?, ?)`).run(n, "x".repeat(6000)));
  writeSync(1, `${n}\n`);
}
