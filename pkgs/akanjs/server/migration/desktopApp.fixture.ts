import { existsSync, writeFileSync } from "node:fs";
import { AkanServer } from "../akanServer";
import { createCrossLib } from "../multiInstance.fixture";
import { migration } from "./migrationDefinition";
import { MigrationLock } from "./migrationLock";
import type { MigrationEntry } from "./migrationRunner";
import { Migrations } from "./migrations";

/** Appended to every title once, so a migration that ran twice or not at all shows. */
const mark = (title: string, letter: string) =>
  migration(title).apply(async ({ table }) => {
    await table("crossItem").rewrite(({ _doc }) => ({ title: `${_doc.title}${letter}` }));
  });

const isFirst = (file: string | undefined) => {
  if (!file || existsSync(file)) return false;
  writeFileSync(file, "");
  return true;
};

const definitions = {
  "202601010000_first": mark("Mark a", "a"),
  "202601020000_second": mark("Mark b", "b"),
  "202601030000_fails": migration("Marks, then fails").apply(async ({ table }) => {
    await table("crossItem").rewrite(({ _doc }) => ({ title: `${_doc.title}f` }));
    throw new Error("the disk of this computer is on fire");
  }),
  "202601030000_unverified": mark("Mark u", "u").verify(() => ["one row was left out"]),
  "202601030000_reports": migration("Only reads").plan(() => ({ summary: { rows: 0 } })),
  "202601030000_cut": migration("Marks one by one, and the first server dies in the middle")
    .config({ transaction: false, batchSize: 1 })
    .apply(async ({ table }) => {
      await table("crossItem").rewrite(({ _doc }) => {
        if (_doc.title === "two" && isFirst(process.env.TEST_CUT)) process.kill(process.pid, "SIGKILL");
        return String(_doc.title).endsWith("c") ? null : { title: `${_doc.title}c` };
      });
    }),
};

//? A lease of a server that died is waited for, a minute in an app.
Object.assign(MigrationLock, { ttlMs: 1500 });

export const server = new AkanServer("desktopApp", {}, undefined, createCrossLib());
export const migrations = new Migrations(
  Object.entries(definitions)
    .filter(([id]) => process.env.TEST_MIGRATIONS?.split(",").includes(id))
    .map(([id, definition]): MigrationEntry => ({ id, checksum: id, load: async () => ({ default: definition }) })),
);
