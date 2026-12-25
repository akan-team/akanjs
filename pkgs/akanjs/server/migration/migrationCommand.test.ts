import { describe, expect, test } from "bun:test";
import { MigrationCommand } from "./migrationCommand";
import { MigrationError } from "./migrationError";
import type { MigrationRunner } from "./migrationRunner";

describe("MigrationCommand", () => {
  test("parses an action, its target and repeated params; list is the default", () => {
    expect(MigrationCommand.parse([])).toMatchObject({ action: "list", target: "", params: {}, json: false });
    expect(
      MigrationCommand.parse([
        "apply",
        "202610211000_owner",
        "--param",
        "shared=primary",
        "--param",
        "note=a=b",
        "--expect",
        "abc",
        "--actor",
        "u1",
        "--json",
      ]),
    ).toEqual({
      action: "apply",
      target: "202610211000_owner",
      params: { shared: "primary", note: "a=b" },
      expect: "abc",
      actor: "u1",
      items: undefined,
      json: true,
    });
    expect(MigrationCommand.parse(["plan", "x", "--items", "0"]).items).toBe(0);
    expect(MigrationCommand.parse(["indexes"])).toMatchObject({ action: "indexes", target: "" });
    expect(MigrationCommand.parse(["prune-indexes", "--actor", "u1"])).toMatchObject({
      action: "prune-indexes",
      actor: "u1",
    });
  });

  test("refuses what no action takes, as a usage error", () => {
    const usage = (argv: string[]) => {
      try {
        MigrationCommand.parse(argv);
      } catch (error) {
        return MigrationError.codeOf(error);
      }
      return null;
    };
    expect(usage(["upgrade"])).toBe("usage");
    expect(usage(["apply"])).toBe("usage");
    expect(usage(["list", "x"])).toBe("usage");
    expect(usage(["plan", "x", "y"])).toBe("usage");
    expect(usage(["plan", "x", "--param", "noValue"])).toBe("usage");
    expect(usage(["plan", "x", "--param", "__proto__=1"])).toBe("usage");
    expect(usage(["plan", "x", "--param", "a=1", "--param", "a=2"])).toBe("usage");
    expect(usage(["plan", "x", "--items", "-1"])).toBe("usage");
    expect(usage(["plan", "x", "--force"])).toBe("usage");
    expect(usage(["plan", "x", "--items", "1e3"])).toBe("usage");
    expect(usage(["apply", "x", "--items", "5"])).toBe("usage");
    expect(usage(["rollback", "x", "--param", "a=1"])).toBe("usage");
    expect(usage(["list", "--actor", "u1"])).toBe("usage");
    expect(usage(["indexes", "x"])).toBe("usage");
    expect(usage(["check", "task"])).toBe("usage");
    expect(usage(["indexes", "--actor", "u1"])).toBe("usage");
    expect(usage(["prune-indexes", "searchConf_scope"])).toBe("usage");
  });

  test("names the command it was invoked as, and finds --json before parsing can fail", () => {
    expect(() => MigrationCommand.parse(["upgrade"], "akan migrate demo")).toThrow("  akan migrate demo plan <id>");
    expect(MigrationCommand.usageOf()).toContain("  ops migrate list [--json]");
    expect(MigrationCommand.jsonOf(["upgrade", "--json"])).toBe(true);
    expect(MigrationCommand.jsonOf(["list"])).toBe(false);
  });

  test("exits 0 when ok, 2 for a caller's mistake, 3 when verify finds problems, 1 for anything else", () => {
    const failure = (code: ConstructorParameters<typeof MigrationError>[0]) =>
      MigrationCommand.failure("apply", new MigrationError(code, "no"));
    expect(MigrationCommand.exitCode({ ok: true, action: "list" })).toBe(0);
    expect(MigrationCommand.exitCode(failure("invalidParam"))).toBe(2);
    expect(MigrationCommand.exitCode(failure("notFound"))).toBe(2);
    expect(MigrationCommand.exitCode(failure("locked"))).toBe(1);
    expect(MigrationCommand.exitCode(failure("alreadyApplied"))).toBe(1);
    expect(MigrationCommand.exitCode(failure("planChanged"))).toBe(1);
    expect(MigrationCommand.exitCode(failure("verifyFailed"))).toBe(3);
    expect(MigrationCommand.failure("plan", new Error("boom"))).toEqual({
      ok: false,
      action: "plan",
      code: "failed",
      error: "boom",
      runId: null,
    });
  });

  test("reports a verify that finds problems as verifyFailed, counting them", async () => {
    const verify = async (problems: string[]) => {
      const runner = { verify: async () => ({ id: "m", runId: "r1", problems }) } as unknown as MigrationRunner;
      return await MigrationCommand.run(runner, MigrationCommand.parse(["verify", "m"]));
    };
    expect(await verify([])).toEqual({ ok: true, action: "verify", id: "m", runId: "r1", problems: [] });
    expect(await verify(["a"])).toMatchObject({ ok: false, code: "verifyFailed", error: "1 problem remains" });
    expect(await verify(["a", "b"])).toMatchObject({ code: "verifyFailed", error: "2 problems remain" });
  });

  test("reports a prune that could not drop every index as failed, with what it did drop", async () => {
    const dropped = { table: "card", name: "card_a", unique: false };
    const failed = { table: "card", name: "card_b", unique: true, error: "locked" };
    const runner = {
      pruneIndexes: async () => ({ dropped: [dropped], failed: [failed] }),
    } as unknown as MigrationRunner;
    const result = await MigrationCommand.run(runner, MigrationCommand.parse(["prune-indexes"]));
    expect(result).toEqual({
      ok: false,
      action: "prune-indexes",
      code: "failed",
      error: "1 of the indexes could not be dropped",
      dropped: [dropped],
      failed: [failed],
    });
    expect(MigrationCommand.exitCode(result)).toBe(1);
  });

  test("says how many rows lack each required field", () => {
    const render = (fields: unknown[]) => MigrationCommand.render({ ok: true, action: "check", fields }, false);
    expect(render([])).toBe("Every stored row holds a value in each field this release requires");
    expect(render([{ table: "task", field: "heading", missing: 1204, rows: 1300 }])).toBe(
      "Rows with no value in a field this release requires, which it reads as empty:\ntask.heading  1204 of 1300",
    );
  });

  test("lists the indexes an earlier release left for a person to read, unique ones marked", () => {
    const render = (indexes: unknown[]) => MigrationCommand.render({ ok: true, action: "indexes", indexes }, false);
    expect(render([])).toBe("This release declares every index an earlier one built");
    expect(
      render([
        { table: "card", name: "card_code_unique", unique: true },
        { table: "card", name: "card_label_1", unique: false },
      ]),
    ).toBe(
      [
        "Kept for an earlier release; drop them with prune-indexes once no instance runs one:",
        "unique  card  card_code_unique",
        "        card  card_label_1",
      ].join("\n"),
    );
  });

  test("a rollback says under its result which rows were added since, and in the one line with --json", () => {
    const result = {
      ok: true,
      action: "rollback" as const,
      id: "m",
      runs: [{ runId: "r2", target: "r1", reverted: 3, skipped: [] }],
      added: [
        { table: "ticket", rows: 2, since: 1_600_000_000_000 },
        { table: "user", rows: 1, since: 1_600_000_000_000 },
      ],
    };
    expect(MigrationCommand.render(result, true)).toBe(JSON.stringify(result));
    expect(MigrationCommand.render(result, false)).toBe(
      [
        JSON.stringify(result, null, 2),
        "Added since the migration began, and left in the shape they were stored in:",
        "  ticket  2 rows, with a createdAt from 2020-09-13T12:26:40.000Z on",
        "  user  1 row, with a createdAt from 2020-09-13T12:26:40.000Z on",
        "A release from before the migration may read their new fields as empty.",
        "Not counted: rows stored in the new shape before the migration was applied.",
      ].join("\n"),
    );
    const none = { ...result, added: [] };
    expect(MigrationCommand.render(none, false)).toBe(JSON.stringify(none, null, 2));
  });

  test("prints one JSON line with --json, and a list a person reads without it", () => {
    const result = {
      ok: true,
      action: "list" as const,
      migrations: [
        {
          id: "202610211000_owner",
          title: "Give every license an owner",
          checksum: "c",
          status: "applied",
          appliedRunId: "r1",
          appliedAt: 1,
          checksumMismatch: true,
          params: [
            { name: "shared", type: "one of duplicate, primary", required: false, default: "duplicate" },
            { name: "org", type: "ID", required: true },
          ],
          irreversible: null,
        },
        {
          id: "202612021530_blankTokens",
          title: "Blank leaked tokens",
          checksum: "d",
          status: "pending",
          appliedRunId: null,
          appliedAt: null,
          checksumMismatch: false,
          params: [],
          irreversible: "the old tokens must not survive",
        },
      ],
    };
    expect(MigrationCommand.render(result, true)).toBe(JSON.stringify(result));
    expect(MigrationCommand.render(result, false)).toBe(
      [
        "applied  202610211000_owner  Give every license an owner  (applied from another version of the script)",
        '         --param shared=<one of duplicate, primary> (default "duplicate")',
        "         --param org=<ID>",
        "pending  202612021530_blankTokens  Blank leaked tokens  (irreversible: the old tokens must not survive)",
      ].join("\n"),
    );
  });
});
