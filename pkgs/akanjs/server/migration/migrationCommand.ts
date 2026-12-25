import { parseArgs } from "node:util";
import type { UndeclaredIndex } from "akanjs/service";
import { isOneOf } from "../../base/isOneOf";
import { MigrationError, type MigrationErrorCode } from "./migrationError";
import type { MigrationListItem, MigrationMissingField, MigrationRunner, UncarriedMigration } from "./migrationRunner";

/** @internal */
export const migrationActions = [
  "list",
  "plan",
  "apply",
  "verify",
  "rollback",
  "check",
  "indexes",
  "prune-indexes",
] as const;
/** @internal */
export type MigrationAction = (typeof migrationActions)[number];
const migrationOptions = ["param", "expect", "actor", "items"] as const;
type MigrationOption = (typeof migrationOptions)[number];

/** @internal */
export interface MigrationArgs {
  action: MigrationAction;
  target: string;
  params: Record<string, string>;
  expect: string | null;
  actor: string | null;
  items: number | undefined;
  json: boolean;
}

/** @internal The last line `ops migrate --json` prints: what Akan Cloud records, keyed by `ok` and `code`. */
export interface MigrationCommandResult {
  ok: boolean;
  action: MigrationAction | null;
  code?: MigrationErrorCode;
  error?: string;
  runId?: string | null;
  [key: string]: unknown;
}

/** @internal */
export class MigrationCommand {
  static readonly #usageCodes = new Set<MigrationErrorCode>(["usage", "invalidParam", "notFound"]);
  static readonly #optionsOf: { [action in MigrationAction]: readonly MigrationOption[] } = {
    list: [],
    plan: ["param", "items", "actor"],
    apply: ["param", "expect", "actor"],
    verify: ["param", "actor"],
    rollback: ["actor"],
    check: [],
    indexes: [],
    "prune-indexes": ["actor"],
  };
  static readonly #untargeted = new Set<MigrationAction>(["list", "check", "indexes", "prune-indexes"]);

  static usageOf(invokedAs = "ops migrate") {
    return [
      "Usage:",
      `  ${invokedAs} list [--json]`,
      `  ${invokedAs} plan <id> [--param <name>=<value>]... [--items <n>] [--actor <id>] [--json]`,
      `  ${invokedAs} apply <id> [--param <name>=<value>]... [--expect <planHash>] [--actor <id>] [--json]`,
      `  ${invokedAs} verify <id> [--param <name>=<value>]... [--actor <id>] [--json]`,
      `  ${invokedAs} rollback <applyRunId|id> [--actor <id>] [--json]`,
      `  ${invokedAs} check [--json]`,
      `  ${invokedAs} indexes [--json]`,
      `  ${invokedAs} prune-indexes [--actor <id>] [--json]`,
    ].join("\n");
  }

  static jsonOf(argv: string[]) {
    return argv.some((arg) => arg === "--json" || arg.startsWith("--json="));
  }

  static parse(argv: string[], invokedAs?: string): MigrationArgs {
    const usage = MigrationCommand.usageOf(invokedAs);
    const { values, positionals } = MigrationCommand.#parseArgs(argv, usage);
    const [action = "list", target = "", ...extra] = positionals;
    if (!isOneOf(migrationActions, action)) throw new MigrationError("usage", `Unknown action "${action}"\n${usage}`);
    if (MigrationCommand.#untargeted.has(action) ? target : !target)
      throw new MigrationError("usage", `${action} ${target ? "takes no id" : "needs an id"}\n${usage}`);
    if (extra.length) throw new MigrationError("usage", `Unexpected arguments: ${extra.join(" ")}`);
    const refused = migrationOptions.find(
      (option) => values[option] !== undefined && !MigrationCommand.#optionsOf[action].includes(option),
    );
    if (refused) throw new MigrationError("usage", `${action} takes no --${refused}\n${usage}`);
    if (values.items !== undefined && !/^\d+$/.test(values.items))
      throw new MigrationError("usage", "--items takes a whole number");
    return {
      action,
      target,
      params: MigrationCommand.#params(values.param ?? []),
      expect: values.expect ?? null,
      actor: values.actor ?? null,
      items: values.items === undefined ? undefined : Number(values.items),
      json: values.json,
    };
  }

  static async run(runner: MigrationRunner, args: MigrationArgs): Promise<MigrationCommandResult> {
    const { action, target, params, expect, actor, items } = args;
    try {
      if (action === "list")
        return { ok: true, action, migrations: await runner.list(), uncarried: await runner.uncarried() };
      if (action === "plan") return { ok: true, action, ...(await runner.plan(target, params, { actor, items })) };
      if (action === "rollback") return { ok: true, action, ...(await runner.rollback(target, { actor })) };
      if (action === "check") return { ok: true, action, fields: await runner.missingFields() };
      if (action === "indexes") return { ok: true, action, indexes: await runner.undeclaredIndexes() };
      if (action === "prune-indexes") {
        const { dropped, failed } = await runner.pruneIndexes({ actor });
        if (!failed.length) return { ok: true, action, dropped, failed };
        return {
          ok: false,
          action,
          code: "failed",
          error: `${failed.length} of the indexes could not be dropped`,
          dropped,
          failed,
        };
      }
      const result =
        action === "apply"
          ? await runner.apply(target, params, { expect, actor })
          : await runner.verify(target, params, { actor });
      if (!result.problems.length) return { ok: true, action, ...result };
      return {
        ok: false,
        action,
        code: "verifyFailed",
        error: MigrationError.remaining(result.problems.length),
        ...result,
      };
    } catch (error) {
      return MigrationCommand.failure(action, error);
    }
  }

  static failure(action: MigrationAction | null, error: unknown): MigrationCommandResult {
    return {
      ok: false,
      action,
      code: MigrationError.codeOf(error),
      error: MigrationError.messageOf(error),
      runId: error instanceof MigrationError ? error.runId : null,
    };
  }

  static exitCode(result: MigrationCommandResult) {
    if (result.ok) return 0;
    if (result.code === "verifyFailed") return 3;
    return result.code && MigrationCommand.#usageCodes.has(result.code) ? 2 : 1;
  }

  //* Waits for stdout to take the line: `ops migrate` exits right after, and an exit drops what a pipe still buffers.
  static async print(result: MigrationCommandResult, json: boolean) {
    const text = `${MigrationCommand.render(result, json)}\n`;
    await new Promise<void>((resolve) => process.stdout.write(text, () => resolve()));
    return MigrationCommand.exitCode(result);
  }

  static render(result: MigrationCommandResult, json: boolean) {
    if (json) return JSON.stringify(result);
    if (result.ok && result.action === "list")
      return [
        MigrationCommand.#renderList(result.migrations as MigrationListItem[]),
        ...MigrationCommand.#renderUncarried(result.uncarried as UncarriedMigration[] | undefined),
      ].join("\n");
    if (result.ok && result.action === "check")
      return MigrationCommand.#renderMissing(result.fields as MigrationMissingField[]);
    if (result.ok && result.action === "indexes")
      return MigrationCommand.#renderIndexes(result.indexes as UndeclaredIndex[]);
    return JSON.stringify(result, null, 2);
  }

  static #renderList(items: MigrationListItem[]) {
    if (!items.length) return "No migration in script/migration/";
    return items
      .map((item) => {
        const note = [
          item.checksumMismatch ? "  (applied from another version of the script)" : "",
          item.irreversible === null ? "" : `  (irreversible: ${item.irreversible})`,
        ].join("");
        const head = `${item.status.padEnd(8)} ${item.id}  ${item.title ?? `cannot load: ${item.error}`}${note}`;
        const params = item.params.map(
          (param) =>
            `--param ${param.name}=<${param.type}>${param.required ? "" : "default" in param ? ` (default ${JSON.stringify(param.default)})` : " (optional)"}`,
        );
        return [head, ...params.map((line) => `         ${line}`)].join("\n");
      })
      .join("\n");
  }

  static #renderMissing(fields: MigrationMissingField[]) {
    if (!fields.length) return "Every stored row holds a value in each field this release requires";
    return [
      "Rows with no value in a field this release requires, which it reads as empty:",
      ...fields.map(({ table, field, missing, rows }) => `${table}.${field}  ${missing} of ${rows}`),
    ].join("\n");
  }

  static #renderUncarried(uncarried: UncarriedMigration[] = []) {
    if (!uncarried.length) return [];
    return [
      ...MigrationCommand.#newestOf("Applied in part", uncarried, "partial"),
      ...MigrationCommand.#newestOf("Applied", uncarried, "applied"),
      "If a newer release ran it, this one may read its rows as empty: rollback <id>, newest first, works without the file.",
      "If its file was deleted once every environment had applied it, leave it as it is.",
    ];
  }

  static #newestOf(said: string, uncarried: UncarriedMigration[], status: UncarriedMigration["status"]) {
    const [newest, ...before] = uncarried.filter((migration) => migration.status === status);
    if (!newest) return [];
    const ranAt = new Date(newest.startedAt).toISOString().slice(0, 16).replace("T", " ");
    const build = newest.buildId ? `, build ${newest.buildId}` : "";
    const others = before.length ? ` and ${before.length} before it` : "";
    return [`${said} here and not in this release: ${newest.id} (${ranAt} UTC${build})${others}.`];
  }

  static #renderIndexes(indexes: UndeclaredIndex[]) {
    if (!indexes.length) return "This release declares every index an earlier one built";
    return [
      "Kept for an earlier release; drop them with prune-indexes once no instance runs one:",
      ...indexes.map(({ table, name, unique }) => `${unique ? "unique" : "      "}  ${table}  ${name}`),
    ].join("\n");
  }

  static #parseArgs(argv: string[], usage: string) {
    try {
      return parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
          param: { type: "string", multiple: true },
          expect: { type: "string" },
          actor: { type: "string" },
          items: { type: "string" },
          json: { type: "boolean", default: false },
        },
      });
    } catch (error) {
      throw new MigrationError("usage", `${MigrationError.messageOf(error)}\n${usage}`);
    }
  }

  static #params(pairs: string[]) {
    const params: Record<string, string> = {};
    for (const pair of pairs) {
      const at = pair.indexOf("=");
      const name = at > 0 ? pair.slice(0, at) : "";
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))
        throw new MigrationError("usage", `--param takes <name>=<value>, not "${pair}"`);
      if (Object.hasOwn(params, name)) throw new MigrationError("usage", `--param ${name} is given twice`);
      params[name] = pair.slice(at + 1);
    }
    return params;
  }
}
