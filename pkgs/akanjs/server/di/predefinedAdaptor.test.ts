import { describe, expect, test } from "bun:test";
import type { DatabaseMode } from "akanjs";
import { type AdaptorCls, PostgresDatabase, SqliteDatabase } from "akanjs/service";
import { collectPredefinedDependencies, getPredefinedAdaptor, predefinedAdaptorRole } from "./predefinedAdaptor";
import { resolveAdaptorHierarchy } from "./resolveHierarchy";

// Registers a mode's adaptor set as DiLifecycle does before any service plugs more. Ids: `local/database-modes/`.
const resolveMode = async (mode: DatabaseMode) => {
  const adaptors = await getPredefinedAdaptor(mode);
  const adaptorMap = new Map<string, AdaptorCls>(
    [...Object.values(adaptors), ...collectPredefinedDependencies(adaptors)].map((adaptor) => [
      adaptor.refName,
      adaptor,
    ]),
  );
  const roles = new Map<AdaptorCls, AdaptorCls>(
    Object.entries(predefinedAdaptorRole).map(([key, role]) => [role, adaptors[key as keyof typeof adaptors]]),
  );
  return () => resolveAdaptorHierarchy(adaptorMap, roles);
};

describe("predefined adaptors per database mode", () => {
  test("single resolves on its own", async () => {
    expect(await resolveMode("single")).not.toThrow();
  });

  test("[M-0] multiple resolves on its own", async () => {
    expect(await resolveMode("multiple")).not.toThrow();
  });

  test("[M-0] cluster resolves on its own", async () => {
    expect(await resolveMode("cluster")).not.toThrow();
  });

  test("[D1] multiple opens the same SQLite as single, and only cluster moves the database", async () => {
    expect((await getPredefinedAdaptor("single")).database).toBe(SqliteDatabase);
    expect((await getPredefinedAdaptor("multiple")).database).toBe(SqliteDatabase);
    expect((await getPredefinedAdaptor("cluster")).database).toBe(PostgresDatabase);
  });

  test("[CFG-5] a mode name that is not one of the three is refused", async () => {
    await expect(getPredefinedAdaptor("clsuter" as DatabaseMode)).rejects.toThrow("The database mode");
    await expect(getPredefinedAdaptor("" as DatabaseMode)).rejects.toThrow("The database mode");
  });
});
