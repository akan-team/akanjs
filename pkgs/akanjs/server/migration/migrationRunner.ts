import { FIELD_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { createDocumentId, DatabaseRegistry, sanitizeJson } from "akanjs/document";
import {
  type DatabaseAdaptor,
  DatabaseUnavailableError,
  descriptorHash,
  type PrunedIndex,
  RawDocumentTable,
  type SqlDocumentStore,
  stableJson,
  StatementProbe,
  type UndeclaredIndex,
} from "akanjs/service";
import { requiredFieldsOf } from "../../constant/getDefault";
import { CutRollbacks } from "./cutRollbacks";
import { MigrationChangeLog, type MigrationChangeLogOption } from "./migrationChangeLog";
import { MigrationChanges, type MigrationSkip } from "./migrationChanges";
import { MigrationContext, type MigrationGet } from "./migrationContext";
import { MigrationDefinition, type MigrationPlan, type MigrationSettings } from "./migrationDefinition";
import { MigrationError } from "./migrationError";
import { MigrationLedger, type MigrationRun, type MigrationRunKind } from "./migrationLedger";
import { MigrationLock } from "./migrationLock";
import type { MigrationParamSpec } from "./migrationParams";
import { MigrationPulse } from "./migrationPulse";
import { MigrationScope } from "./migrationScope";
import { MigrationScriptError } from "./migrationScriptError";
import { MigrationUndo } from "./migrationUndo";
import { type MigrationAddedRows, RowsAddedSince } from "./rowsAddedSince";
import { UncarriedRuns } from "./uncarriedRuns";

export interface MigrationEntry {
  id: string;
  /** sha256 of the script's source: the ledger keeps which version of a script ran. */
  checksum: string;
  load: () => Promise<{ default?: unknown }>;
}

export interface MigrationRunnerOption {
  database: DatabaseAdaptor;
  get?: MigrationGet;
  buildId?: string | null;
  logger?: Logger;
}

export type MigrationStatus = "pending" | "applied" | "partial";

export interface MigrationListItem {
  id: string;
  title: string | null;
  checksum: string;
  /** `partial`: an apply outside one transaction failed after committing some of its batches. */
  status: MigrationStatus;
  appliedRunId: string | null;
  appliedAt: number | null;
  /** The applied run ran another version of the script than this build carries. */
  checksumMismatch: boolean;
  params: MigrationParamSpec[];
  irreversible: string | null;
  error?: string;
}

/** Written to this database, and in no `script/migration/` of this build: a newer build ran it, or its file was deleted. */
export interface UncarriedMigration {
  id: string;
  /** `partial` when its apply was cut off, or has been in one batch for longer than the lock lasts. */
  status: "applied" | "partial";
  runId: string;
  startedAt: number;
  buildId: string | null;
}

export interface MigrationPlanResult {
  id: string;
  runId: string;
  planHash: string;
  params: Record<string, unknown>;
  irreversible: string | null;
  summary: unknown;
  items: unknown[];
  itemCount: number;
}

export interface MigrationApplyResult {
  id: string;
  runId: string;
  planHash: string;
  summary: unknown;
  changes: number;
  problems: string[];
}

export interface MigrationVerifyResult {
  id: string;
  runId: string;
  problems: string[];
}

export interface MigrationRollbackRun {
  runId: string;
  target: string;
  reverted: number;
  skipped: MigrationSkip[];
}

export interface MigrationRollbackResult {
  id: string;
  runs: MigrationRollbackRun[];
  /** Rows the app stored since the migration began, in the tables it reshaped: they stay as they were stored. */
  added: MigrationAddedRows[];
}

export interface MigrationPruneResult {
  dropped: UndeclaredIndex[];
  failed: PrunedIndex[];
}

export interface MigrationMissingField {
  table: string;
  field: string;
  /** Rows without the field or with `null` in it, removed ones too, of the `rows` the table holds. */
  missing: number;
  rows: number;
}

export class MigrationRunner {
  static readonly defaultItemNum = 100;
  readonly #entries: MigrationEntry[];
  readonly #database: DatabaseAdaptor;
  readonly #get: MigrationGet;
  readonly #buildId: string | null;
  readonly #logger: Logger;
  readonly #ledger: MigrationLedger;

  constructor(entries: MigrationEntry[], { database, get, buildId = null, logger }: MigrationRunnerOption) {
    this.#entries = entries;
    this.#database = database;
    this.#get =
      get ??
      (() => {
        throw new MigrationScriptError(
          "serverNotBooted",
          "ctx.get needs a booted server; run migrations through akan migrate or ops migrate",
        );
      });
    this.#buildId = buildId;
    this.#logger = logger ?? new Logger("Migration");
    this.#ledger = new MigrationLedger(() => database.getConnection());
  }

  async list(): Promise<MigrationListItem[]> {
    const isHeld = (await this.#lock().heldFor()) > 0;
    const runs = await this.#ledger.runsOf();
    return await Promise.all(
      this.#entries.map(async (entry) => {
        const state = await this.#ledger.state(
          runs.filter((run) => run.migrationId === entry.id),
          { isHeld },
        );
        const status: MigrationStatus = state.applied ? "applied" : state.partial.length ? "partial" : "pending";
        const item: MigrationListItem = {
          id: entry.id,
          title: null,
          checksum: entry.checksum,
          status,
          appliedRunId: state.applied?.id ?? null,
          appliedAt: state.applied?.finishedAt ?? null,
          checksumMismatch: !!state.applied && state.applied.checksum !== entry.checksum,
          params: [],
          irreversible: null,
        };
        try {
          const definition = await MigrationRunner.#definition(entry);
          item.title = definition.title;
          item.params = definition.params.specs();
          item.irreversible = definition.irreversibleReason;
        } catch (error) {
          item.error = MigrationError.messageOf(error);
        }
        return item;
      }),
    );
  }

  /** What is left to apply, oldest first, from migration `from` on. One without `.apply()` only reports, so it never is. */
  async pending(from: string | null = null): Promise<string[]> {
    const pending: string[] = [];
    for (const entry of await this.#unapplied()) {
      if (from !== null && entry.id < from) continue;
      const definition = await MigrationRunner.#definition(entry).catch(() => null);
      if (!definition || definition.applyStage) pending.push(entry.id);
    }
    return pending;
  }

  /** Records migrations as applied without running them, all or those before `before`: no row has the older shape. */
  async baseline({ actor = null, before = null }: { actor?: string | null; before?: string | null } = {}) {
    const unapplied = (await this.#unapplied()).filter(({ id }) => before === null || id < before);
    if (!unapplied.length) return;
    await this.#database.transaction(async () => {
      for (const entry of unapplied) {
        const run = await this.#begin("apply", entry, { params: {}, actor });
        await this.#ledger.complete(run.id, { summary: { changes: 0, baseline: true } });
      }
    });
  }

  async #unapplied() {
    const runs = await this.#ledger.runsOf();
    const unapplied: MigrationEntry[] = [];
    for (const entry of this.#entries)
      if (!(await this.#ledger.state(runs.filter((run) => run.migrationId === entry.id))).applied)
        unapplied.push(entry);
    return unapplied;
  }

  /** What an older build cannot tell from its own files, newest first; `rollback` undoes one without its script. */
  async uncarried(): Promise<UncarriedMigration[]> {
    const carried = new Set(this.#entries.map(({ id }) => id));
    return await UncarriedRuns.of(await this.#ledger.runsOf(), carried, {
      isHeld: (await this.#lock().heldFor()) > 0,
      changesOf: async (runId) => await MigrationChangeLog.count(this.#database.getConnection(), runId),
    });
  }

  async undeclaredIndexes(): Promise<UndeclaredIndex[]> {
    const indexes: UndeclaredIndex[] = [];
    for (const store of this.#stores()) indexes.push(...(await store.undeclaredIndexes()));
    return indexes;
  }

  async pruneIndexes({ actor = null }: { actor?: string | null } = {}): Promise<MigrationPruneResult> {
    const pruned: PrunedIndex[] = [];
    for (const store of this.#stores()) pruned.push(...(await store.pruneUndeclaredIndexes()));
    const failed = pruned.filter(({ error }) => error !== undefined);
    const dropped = pruned.filter(({ error }) => error === undefined);
    this.#logger.info(
      `prune-indexes${actor ? ` for ${actor}` : ""}: ${dropped.length} dropped, ${failed.length} failed to drop`,
    );
    return { dropped, failed };
  }

  /**
   * The fields this release requires and names no value for, where a stored row has none. Reads each table once, and
   * opens no store, which would build this release's indexes beside the server that serves the app.
   */
  async missingFields(): Promise<MigrationMissingField[]> {
    const { dialect } = this.#database;
    if (!dialect) throw new MigrationError("failed", "This database adaptor names no SQL dialect to read rows with");
    const found: MigrationMissingField[] = [];
    for (const { refName: table, doc } of DatabaseRegistry.getDatabases()) {
      const fields = requiredFieldsOf(doc[FIELD_META]);
      const raw = new RawDocumentTable(table, () => this.#database.getConnection(), dialect);
      const { rows, missing } = await raw.countMissing(fields);
      for (const [field, num] of Object.entries(missing)) if (num) found.push({ table, field, missing: num, rows });
    }
    return found;
  }

  #stores(): SqlDocumentStore[] {
    const stores = this.#database.stores?.();
    if (!stores) throw new MigrationError("failed", "This database adaptor keeps no model stores to read indexes from");
    return stores;
  }

  async plan(
    id: string,
    raw: Record<string, string> = {},
    { actor = null, items = MigrationRunner.defaultItemNum }: { actor?: string | null; items?: number } = {},
  ): Promise<MigrationPlanResult> {
    const { entry, definition } = await this.#load(id);
    const params = definition.params.parse(raw);
    return await this.#locked(async (lock) => {
      const run = await this.#begin("plan", entry, { params, actor });
      try {
        const plan = await this.#plan(definition, id, params, new MigrationPulse(lock));
        const planHash = await MigrationRunner.#planHash(params, plan, definition.irreversibleReason);
        await this.#ledger.finish(run.id, { status: "done", planHash, summary: { plan: plan.summary } });
        const report = (sanitizeJson(plan.items ?? []) ?? []) as unknown[];
        return {
          id,
          runId: run.id,
          planHash,
          params: MigrationRunner.#json(params),
          irreversible: definition.irreversibleReason,
          summary: sanitizeJson(plan.summary),
          items: report.slice(0, Math.max(0, items)),
          itemCount: report.length,
        };
      } catch (error) {
        throw await this.#failed(run.id, error);
      }
    });
  }

  /**
   * Recomputes the plan inside the run's own transaction and refuses when it no longer hashes to `expect`, the plan a
   * person approved. Verify runs once the writes commit; its problems leave the run applied but the result not ok.
   */
  async apply(
    id: string,
    raw: Record<string, string> = {},
    {
      expect = null,
      actor = null,
      strict = false,
    }: {
      expect?: string | null;
      actor?: string | null;
      /** Nobody reads the result: a verify that finds problems fails the run, which takes its transaction back. */
      strict?: boolean;
    } = {},
  ): Promise<MigrationApplyResult> {
    const { entry, definition } = await this.#load(id);
    const applyStage = definition.applyStage;
    if (!applyStage) throw new MigrationError("usage", `${id} declares no .apply()`);
    const params = definition.params.parse(raw);
    const settings = definition.settings;
    const irreversible = definition.irreversibleReason;
    const recorded = irreversible === null ? { settings } : { settings, irreversible };
    return await this.#locked(async (lock) => {
      const runs = await this.#ledger.runsOf(id);
      const state = await this.#ledger.state(runs);
      if (state.applied)
        throw new MigrationError("alreadyApplied", `${id} was applied by run ${state.applied.id}; roll it back first`);
      const resumed = settings.transaction ? null : (state.partial[0] ?? null);
      if (resumed && MigrationRunner.#hashable(resumed.params) !== MigrationRunner.#hashable(params))
        throw new MigrationError(
          "invalidParam",
          `run ${resumed.id} stopped partway with other params; apply with the same params to resume it, or roll it back`,
        );
      //? A rollback cut short reverted rows below the checkpoint as well, so a run one touched starts over.
      const checkpoint =
        resumed && !runs.some((run) => run.kind === "rollback" && run.target === resumed.id)
          ? resumed.checkpoint
          : null;
      //* Recorded as it starts: a run that crashes keeps them, and a rollback without its script runs as it did.
      const run = await this.#begin("apply", entry, { params, actor, checkpoint, summary: recorded });
      const pulse = new MigrationPulse(lock, this.#holdWarning(id, settings.transaction));
      const log = this.#changeLog(run.id, { keepBefore: irreversible === null });
      const scope = new MigrationScope({
        database: this.#database,
        readOnly: false,
        batchSize: settings.batchSize,
        log,
        checkpoints: settings.transaction ? null : { runId: run.id, ledger: this.#ledger, resumed: checkpoint ?? {} },
        beat: async () => await pulse.beat({ strict: true }),
      });
      const planned: { hash: string; summary: unknown; changes: number } = { hash: "", summary: null, changes: 0 };
      try {
        await this.#run(pulse, settings.transaction, async () => {
          //* Postgres: plan and writes read one snapshot, and a row the live server changed since fails the run.
          if (settings.transaction && scope.dialect.name === "postgres")
            await scope.connection().execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
          const plan = await this.#plan(definition, id, params, pulse);
          planned.hash = await MigrationRunner.#planHash(params, plan, irreversible);
          planned.summary = sanitizeJson(plan.summary);
          if (expect && expect !== planned.hash)
            throw new MigrationError("planChanged", `${id}'s plan changed since it was approved; plan it again`);
          await log.together(async () => {
            await applyStage(this.#context(id, params, scope), plan);
            if (strict) MigrationRunner.#assertVerified(id, await this.#verify(definition, id, params, pulse));
          });
          planned.changes = await MigrationChangeLog.count(this.#database.getConnection(), run.id);
          await pulse.beat({ strict: true, force: true });
          //* Recorded done in the writing transaction, so committed writes are never taken for a run to repeat.
          await this.#ledger.complete(run.id, {
            planHash: planned.hash,
            summary: { plan: planned.summary, changes: planned.changes, ...recorded },
          });
        });
      } catch (error) {
        if ((await this.#ledger.get(run.id))?.status !== "done") {
          const changes = await MigrationChangeLog.count(this.#database.getConnection(), run.id);
          throw await this.#failed(run.id, settings.transaction ? MigrationRunner.#outpaced(error, id) : error, {
            status: MigrationError.codeOf(error) === "planChanged" ? "aborted" : "failed",
            planHash: planned.hash || null,
            summary: { plan: planned.summary, changes, ...recorded },
          });
        }
        this.#committedThenFailed(id, error);
      }
      await this.#database.rowsWritten?.(log.written);
      const problems = strict ? [] : await this.#verify(definition, id, params, pulse);
      await this.#ledger.finish(run.id, {
        status: "done",
        planHash: planned.hash,
        summary: { plan: planned.summary, changes: planned.changes, ...recorded, problems },
      });
      return {
        id,
        runId: run.id,
        planHash: planned.hash,
        summary: planned.summary,
        changes: planned.changes,
        problems,
      };
    });
  }

  async verify(id: string, raw: Record<string, string> = {}, { actor = null }: { actor?: string | null } = {}) {
    const { entry, definition } = await this.#load(id);
    if (!definition.verifyStage) throw new MigrationError("usage", `${id} declares no .verify()`);
    const params = definition.params.parse(raw);
    return await this.#locked(async (lock): Promise<MigrationVerifyResult> => {
      const run = await this.#begin("verify", entry, { params, actor });
      const problems = await this.#verify(definition, id, params, new MigrationPulse(lock));
      await this.#ledger.finish(
        run.id,
        problems.length
          ? { status: "failed", summary: { problems }, error: MigrationError.remaining(problems.length) }
          : { status: "done", summary: { problems } },
      );
      return { id, runId: run.id, problems };
    });
  }

  /**
   * `target` is the newest apply run, or a migration id for every run of it not yet rolled back, newest first. Works
   * for a script this build no longer carries: the change log and the settings the apply ran with are enough.
   */
  async rollback(target: string, { actor = null }: { actor?: string | null } = {}): Promise<MigrationRollbackResult> {
    return await this.#locked(async (lock) => {
      const applies = await this.#rollbackTargets(target);
      for (const apply of applies) await this.#assertReversible(apply);
      const runs: MigrationRollbackRun[] = [];
      for (const apply of applies) runs.push(await this.#rollbackRun(apply, actor, lock));
      return { id: applies[0]?.migrationId ?? target, runs, added: await this.#addedSince(applies) };
    });
  }

  // The rollback is done by now, so a count that fails is no failure of it.
  async #addedSince(applies: MigrationRun[]) {
    const { dialect } = this.#database;
    try {
      return dialect ? await RowsAddedSince.of(() => this.#database.getConnection(), dialect, applies) : [];
    } catch (error) {
      this.#logger.warn(`could not count the rows added since the migration: ${MigrationError.messageOf(error)}`);
      return [];
    }
  }

  async #rollbackTargets(target: string) {
    const run = await this.#ledger.get(target);
    if (run) {
      if (run.kind !== "apply") throw new MigrationError("usage", `run ${target} is a ${run.kind}, not an apply`);
      const live = await this.#liveApplies(run.migrationId);
      if (!live.some(({ id }) => id === run.id))
        throw new MigrationError("notApplied", `run ${target} has nothing left to roll back`);
      const newest = live[0];
      if (newest && newest.id !== run.id)
        throw new MigrationError(
          "usage",
          `run ${newest.id} applied ${run.migrationId} after run ${target} and may build on it; roll back ${run.migrationId} to undo both, newest first`,
        );
      return [run];
    }
    const applies = await this.#liveApplies(target);
    if (!applies.length) {
      if (!this.#entries.some(({ id }) => id === target))
        throw new MigrationError("notFound", `${target} is neither a migration of this build nor a run in the ledger`);
      throw new MigrationError("notApplied", `${target} has no applied run to roll back`);
    }
    return applies;
  }

  //? The script's declaration counts too: a run applied before it still holds the values it means to keep erased.
  async #assertReversible(apply: MigrationRun) {
    const entry = this.#entries.find(({ id }) => id === apply.migrationId);
    const recorded = apply.summary?.irreversible;
    const reason =
      (typeof recorded === "string" ? recorded : null) ??
      (entry ? (await MigrationRunner.#definition(entry)).irreversibleReason : null);
    if (reason !== null)
      throw new MigrationError(
        "irreversible",
        `${apply.migrationId} is irreversible (${reason}), so run ${apply.id} cannot be rolled back`,
      );
  }

  async #liveApplies(migrationId: string) {
    const state = await this.#ledger.state(await this.#ledger.runsOf(migrationId));
    return [state.applied, ...state.partial]
      .filter((apply): apply is MigrationRun => !!apply)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async #rollbackRun(apply: MigrationRun, actor: string | null, lock: MigrationLock): Promise<MigrationRollbackRun> {
    const entry = this.#entries.find(({ id }) => id === apply.migrationId) ?? null;
    const definition = entry ? await MigrationRunner.#definition(entry) : null;
    if (entry && entry.checksum !== apply.checksum)
      this.#logger.warn(
        `${apply.migrationId} changed since run ${apply.id} applied it; rolling back with this build's`,
      );
    const settings = definition?.settings ?? MigrationRunner.#settingsOf(apply);
    const rollbackStage = definition?.rollbackStage ?? null;
    const cut = new CutRollbacks(await this.#ledger.runsOf(apply.migrationId), apply, { isDefault: !rollbackStage });
    const checkpoint = rollbackStage ? null : CutRollbacks.marker;
    const run = await this.#begin("rollback", entry ?? { id: apply.migrationId, checksum: apply.checksum }, {
      params: apply.params ?? {},
      actor,
      target: apply.id,
      checkpoint,
    });
    const pulse = new MigrationPulse(lock, this.#holdWarning(apply.migrationId, settings.transaction));
    const log = this.#changeLog(run.id, { namesUndone: true });
    const scope = new MigrationScope({
      database: this.#database,
      readOnly: false,
      batchSize: settings.batchSize,
      log,
      checkpoints:
        checkpoint && !settings.transaction ? { runId: run.id, ledger: this.#ledger, resumed: checkpoint } : null,
      beat: async () => await pulse.beat({ strict: true }),
    });
    const params = definition ? definition.params.revive(apply.params ?? {}) : (apply.params ?? {});
    const ctx = this.#context(apply.migrationId, params, scope);
    const undo = new MigrationUndo(scope, cut, { ownsTransaction: !settings.transaction });
    const changes = new MigrationChanges(
      async (below, limit) => await MigrationChangeLog.page(this.#database.getConnection(), apply.id, below, limit),
      (name) => ctx.table(name),
      cut.from,
      async (page) => await undo.page(page),
    );
    const summary = () => ({ reverted: changes.reverted, skipped: changes.skipped });
    try {
      await this.#run(pulse, settings.transaction, async () => {
        await log.together(async () => {
          if (rollbackStage) await rollbackStage(ctx, changes);
          else await changes.revertAll();
        });
        await pulse.beat({ strict: true, force: true });
        await this.#ledger.complete(run.id, { summary: summary() });
      });
    } catch (error) {
      if ((await this.#ledger.get(run.id))?.status !== "done")
        throw await this.#failed(run.id, error, { summary: summary() });
      this.#committedThenFailed(apply.migrationId, error);
    }
    await this.#database.rowsWritten?.(log.written);
    return { runId: run.id, target: apply.id, ...summary() };
  }

  async #plan(
    definition: MigrationDefinition<Record<string, unknown>>,
    id: string,
    params: Record<string, unknown>,
    pulse: MigrationPulse,
  ) {
    const scope = this.#readScope(definition.settings.batchSize, pulse);
    const plan = definition.planStage ? await definition.planStage(this.#context(id, params, scope)) : { summary: {} };
    return plan;
  }

  async #verify(
    definition: MigrationDefinition<Record<string, unknown>>,
    id: string,
    params: Record<string, unknown>,
    pulse: MigrationPulse,
  ) {
    if (!definition.verifyStage) return [];
    const scope = this.#readScope(definition.settings.batchSize, pulse);
    try {
      return (await definition.verifyStage(this.#context(id, params, scope))).map(String);
    } catch (error) {
      this.#logger.error(
        `${id} verify threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      return [`verify threw: ${MigrationError.messageOf(error)}`];
    }
  }

  static #assertVerified(id: string, problems: string[]) {
    if (!problems.length) return;
    const found = problems.slice(0, 3).join("; ");
    throw new MigrationError("verifyFailed", `${id}: ${MigrationError.remaining(problems.length)}: ${found}`);
  }

  #context(id: string, params: Record<string, unknown>, scope: MigrationScope) {
    return new MigrationContext({ id, params, logger: new Logger(`Migration:${id}`), get: this.#get, scope });
  }

  #readScope(batchSize: number, pulse: MigrationPulse) {
    return new MigrationScope({
      database: this.#database,
      readOnly: true,
      batchSize,
      beat: async () => await pulse.beat({ strict: false }),
    });
  }

  async #run(pulse: MigrationPulse, transaction: boolean, fn: () => Promise<void>) {
    if (transaction) await this.#database.transaction(async () => await pulse.hold(fn));
    else await fn();
  }

  #holdWarning(id: string, transaction: boolean) {
    if (!transaction || this.#database.dialect?.name !== "sqlite") return null;
    return (heldMs: number) =>
      this.#logger.warn(
        `${id} has held the SQLite write lock for ${Math.round(heldMs / 1000)}s; the live server's writes fail until it commits. A long run belongs in .config({ transaction: false })`,
      );
  }

  // A hook the run's writes queued for after their commit, such as a model's post-save, threw once they were in.
  #committedThenFailed(id: string, error: unknown) {
    this.#logger.warn(`${id} committed, but what ran after the commit failed: ${MigrationError.messageOf(error)}`);
  }

  #changeLog(runId: string, option: Pick<MigrationChangeLogOption, "keepBefore" | "namesUndone">) {
    const isPostgres = this.#database.dialect?.name === "postgres";
    return new MigrationChangeLog(runId, () => this.#database.getConnection(), {
      ...option,
      transactionKey: isPostgres ? () => this.#database.transactionKey?.() : undefined,
    });
  }

  #lock() {
    return new MigrationLock(() => this.#database.getConnection(), {
      inBand: this.#database.dialect?.name === "sqlite",
    });
  }

  static async #lockedBy(lock: MigrationLock) {
    const left = Math.ceil((await lock.heldFor()) / 1000);
    return new MigrationError(
      "locked",
      `Another migration run holds the lock; try again once it finishes${left ? `. Or, if none is at work, one was killed: try again in ${left}s` : ""}`,
    );
  }

  //? A migration reads every row on purpose, so the dev query-plan check leaves what it sends alone.
  async #locked<T>(fn: (lock: MigrationLock) => Promise<T>) {
    return await StatementProbe.unplanned(async () => {
      const lock = this.#lock();
      if (!(await lock.acquire())) throw await MigrationRunner.#lockedBy(lock);
      try {
        await this.#ledger.interruptRunning();
        return await fn(lock);
      } finally {
        await lock.release();
      }
    });
  }

  async #begin(
    kind: MigrationRunKind,
    entry: Pick<MigrationEntry, "id" | "checksum">,
    {
      params,
      actor,
      target = null,
      checkpoint = null,
      summary = null,
    }: {
      params: Record<string, unknown>;
      actor: string | null;
      target?: string | null;
      checkpoint?: Record<string, string> | null;
      summary?: Record<string, unknown> | null;
    },
  ) {
    return await this.#ledger.insert({
      id: createDocumentId(),
      migrationId: entry.id,
      kind,
      status: "running",
      target,
      checksum: entry.checksum,
      buildId: this.#buildId,
      params: MigrationRunner.#json(params),
      planHash: null,
      summary,
      actor,
      checkpoint,
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
    });
  }

  //* 40001 is Postgres's serialization_failure: the app wrote to a row after the run's transaction began.
  static #outpaced(error: unknown, id: string) {
    if (!DatabaseUnavailableError.is(error, "databaseConflict")) return error;
    const { cause } = error;
    if ((cause as { code?: unknown } | null)?.code !== "40001") return error;
    return new MigrationError(
      "failed",
      `${id} changed nothing: the app wrote to a row before the migration reached it (${MigrationError.messageOf(cause)}). Apply it while nothing writes to the table, or declare .config({ transaction: false }) to commit batch by batch`,
      { cause: error },
    );
  }

  async #failed(
    runId: string,
    error: unknown,
    {
      status = "failed",
      planHash = null,
      summary = null,
    }: { status?: "failed" | "aborted"; planHash?: string | null; summary?: Record<string, unknown> | null } = {},
  ) {
    if (status === "failed")
      this.#logger.error(
        `run ${runId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    await this.#ledger.finish(runId, { status, planHash, summary, error: MigrationError.messageOf(error) });
    return MigrationError.recorded(error, runId);
  }

  async #load(id: string) {
    const entry = this.#entries.find((entry) => entry.id === id);
    if (!entry) throw new MigrationError("notFound", `This build carries no migration "${id}"`);
    return { entry, definition: await MigrationRunner.#definition(entry) };
  }

  static async #definition(entry: MigrationEntry) {
    const definition = (await entry.load()).default;
    if (!MigrationDefinition.is(definition))
      throw new MigrationError("failed", `script/migration/${entry.id}.ts must export default migration(...)`);
    return definition;
  }

  static #settingsOf(apply: MigrationRun): MigrationSettings {
    const recorded = apply.summary?.settings as Partial<MigrationSettings> | undefined;
    return { ...MigrationDefinition.defaultSettings, ...recorded };
  }

  //? Only when declared, so the hash of a plan approved before `.irreversible()` existed still matches.
  static async #planHash(params: Record<string, unknown>, plan: MigrationPlan, irreversible: string | null) {
    const hashed = { params: sanitizeJson(params), plan: sanitizeJson(plan) };
    return await descriptorHash(irreversible === null ? hashed : { ...hashed, irreversible });
  }

  static #hashable(params: Record<string, unknown> | null) {
    return stableJson(sanitizeJson(params ?? {}));
  }

  static #json(params: Record<string, unknown>) {
    return (sanitizeJson(params) ?? {}) as Record<string, unknown>;
  }
}
