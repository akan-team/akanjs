import { createHash } from "node:crypto";
import { Logger } from "akanjs/common";
import {
  type SentStatement,
  StatementFingerprint,
  type StatementPlanner,
  StatementProbe,
  type StatementSite,
} from "akanjs/service";
import { isLocalDevRuntime, type SignalTrace } from "akanjs/signal";
import { envList } from "../serverEnv";
import type { IndexAdvice } from "./filterWalk";
import type { PlanState, SiteSeries, StatementStat } from "./statementMetrics";

interface PlanFinding {
  scans: string | null;
  sorts: boolean;
}

interface CheckedStatement {
  readonly stat: StatementStat;
  readonly variant: string;
  readonly series: SiteSeries;
  readonly sentBy: string;
}

const SCAN = /^(?:SCAN (?:TABLE )?"?([^"\s]+)"?$|\s*(?:->\s+)?(?:Parallel )?Seq Scan on "?([^"\s]+)"?)/;
const SORT = /^(?:USE TEMP B-TREE FOR ORDER BY|\s*(?:->\s+)?Sort)$/;
//? `ListRace` reads this way only rows an index found and fewer than the walk along the sort would pass, or the few
//? such a walk was full within before, `MemberReads` those the index of a list found.
const FOUND_ROWS =
  / WHERE (?:rowid IN \(SELECT rowid FROM |"id" IN \(SELECT )| UNION ALL SELECT \* FROM | FROM \(\(SELECT 1 FROM | AS "walk" WHERE /;
const sortsFoundRows = (sql: string) => {
  const at = sql.search(FOUND_ROWS);
  return at >= 0 && sql.includes(" ORDER BY ", at);
};
//? What `ListRace` asks before the page itself, or reads as the page: an index would end both.
const LOOK_AHEAD = /\) AS "walk" WHERE /;
const SEARCH_TABLES = /"search_(?:fts|doc)"|\bsearch_(?:fts|doc)\b/;
const AGGREGATE_OPS = new Set(["count", "insight"]);
const MAX_WARNINGS = 500;

export class StatementPlanCheck {
  static readonly minRows = 1_000;
  readonly #ignored: ReadonlySet<string>;
  readonly #warned = new Set<string>();
  readonly #logger = new Logger("QueryPlan");
  readonly #summarizes: boolean;
  readonly #summary = new Map<string, string>();
  readonly #pending = new Set<Promise<void>>();

  /** `summarizes` holds every finding until `flush()`, for a test run. */
  constructor(ignored: Iterable<string> = [], { summarizes = false }: { summarizes?: boolean } = {}) {
    this.#ignored = new Set(ignored);
    this.#summarizes = summarizes;
  }

  static fromEnv(): StatementPlanCheck | null {
    const summarizes = process.env.AKAN_TEST_SIGNAL === "1";
    if (!summarizes && !isLocalDevRuntime()) return null;
    const ignored = envList("AKAN_QUERY_PLAN_IGNORE") ?? [];
    if (ignored.includes("all")) return null;
    return new StatementPlanCheck(ignored, { summarizes });
  }

  async flush() {
    if (!this.#summarizes) return;
    await Promise.all(this.#pending);
    if (!this.#summary.size) return;
    const lines = [...this.#summary.values()];
    this.#summary.clear();
    this.#warned.clear();
    this.#logger.warn(
      `${lines.length} query plan finding(s) in this test run. Add the index to the model's _onSchema, or list the fingerprint in AKAN_QUERY_PLAN_IGNORE to accept it.\n${lines.map((line) => `- ${line}`).join("\n")}`,
    );
  }

  consider(
    stat: StatementStat,
    statement: SentStatement,
    params: readonly unknown[],
    site: StatementSite | undefined,
    series: SiteSeries,
    trace: SignalTrace | undefined,
    isSlow = false,
  ) {
    const { planner, sql } = statement;
    const variant = createHash("sha256").update(sql).digest("hex").slice(0, 12);
    const state = stat.planOf(variant);
    const isDue = state.epoch !== StatementProbe.schemaEpoch && stat.count >= state.dueAt;
    if (state.pending || (!isDue && (!isSlow || state.slowEpoch === StatementProbe.schemaEpoch))) return;
    if (isSlow) state.slowEpoch = StatementProbe.schemaEpoch;
    if (!planner || !this.#checks(stat, planner, site)) {
      state.epoch = StatementProbe.schemaEpoch;
      return;
    }
    state.pending = true;
    const sentBy = trace ? trace.endpoint : "none";
    const checked = { stat, variant, series, sentBy };
    const pending = this.#check(checked, state, planner, sql, [...params], isSlow).finally(() => {
      state.pending = false;
      this.#pending.delete(pending);
    });
    this.#pending.add(pending);
  }

  #checks(stat: StatementStat, planner: StatementPlanner, site: StatementSite | undefined) {
    const { fingerprint, verb, table, text } = stat.shape;
    if (this.#ignored.has(fingerprint) || site?.planned === false) return false;
    if (verb !== "select" && verb !== "update" && verb !== "delete") return false;
    if (!table || !planner.isModelTable(table) || SEARCH_TABLES.test(text)) return false;
    return true;
  }

  async #check(
    checked: CheckedStatement,
    state: PlanState,
    planner: StatementPlanner,
    sql: string,
    params: readonly unknown[],
    isSlow: boolean,
  ) {
    const { stat, series } = checked;
    const epoch = StatementProbe.schemaEpoch;
    const table = stat.shape.table ?? "";
    try {
      const plan = await planner.explain(sql, params);
      //? Loaded here to stay out of `server.js`: production never runs this check.
      const [{ FilterWalk }, { sumIndexOf }, { EmptyFieldRead }] = await Promise.all([
        import("./filterWalk"),
        import("./sumIndex"),
        import("./emptyFieldRead"),
      ]);
      const declares = (path: string) => planner.declaresPath?.(table, path) ?? !path.includes(".");
      const isHeld = (paths: readonly string[]) => planner.holdsFields?.(table, paths) ?? false;
      const summed = isSlow ? sumIndexOf(sql, declares, isHeld) : null;
      const walk = new FilterWalk(
        sql,
        declares,
        (path) => planner.leadsIndex?.(table, path) ?? false,
        (path) => planner.listsValues?.(table, path) ?? false,
      );
      const walked = FilterWalk.walks(plan, table, await planner.partialIndexes?.(table)) ? walk.advice() : null;
      const emptied = async () => await new EmptyFieldRead(walk, table, planner).advice(sql, plan, params);
      const advice = summed ?? walked ?? (await emptied().catch(() => null));
      //? An unfiltered count binds nothing (its filter compiles to `1 = 1`), and a count must read every row to answer.
      const answersByReading = !params.length && AGGREGATE_OPS.has(series.op);
      const large =
        !answersByReading && (await planner.rowsUpTo(table, StatementPlanCheck.minRows)) >= StatementPlanCheck.minRows;
      const { scans, sorts } = StatementPlanCheck.findingOf(plan, table);
      const finding = large ? { scans, sorts: sorts && !sortsFoundRows(sql) } : { scans: null, sorts: false };
      if (advice || finding.scans || finding.sorts) this.#warn(checked, finding, advice, plan);
      if (advice || large || answersByReading) state.epoch = epoch;
      else state.dueAt = Math.max(stat.count * 2, 16);
    } catch {
      state.epoch = epoch;
    }
  }

  static #readBy(table: string, { fields, isSum, emptied }: IndexAdvice) {
    if (emptied)
      return `passes the rows of "${table}" that leave ${emptied} empty to filter on ${fields.join(", ")}, which has an index of its own`;
    return isSum
      ? `opens the documents of "${table}" to add up ${fields.join(", ")}`
      : `reads every live row of "${table}" to filter on ${fields.join(", ")}`;
  }

  static findingOf(plan: readonly string[], table: string): PlanFinding {
    let scans: string | null = null;
    let sorts = false;
    for (const line of plan) {
      const scan = SCAN.exec(line);
      if (scan && (scan[1] ?? scan[2]) === table) scans = table;
      if (SORT.test(line)) sorts = true;
    }
    return { scans, sorts };
  }

  //? Security: a Postgres plan prints the values it was planned with, so its text is scrubbed of literals first.
  #warn(
    { stat, variant, series, sentBy }: CheckedStatement,
    finding: PlanFinding,
    advice: IndexAdvice | null,
    plan: readonly string[],
  ) {
    const planText = plan.map((line) => StatementFingerprint.scrub(line).trim()).join("; ");
    const { fingerprint, text, table } = stat.shape;
    const looked = `${table}\u0000${advice?.line}`;
    const key =
      advice && LOOK_AHEAD.test(text)
        ? looked
        : `${fingerprint}\u0000${this.#summarizes ? (advice?.line ?? "") : `${variant}\u0000${planText}`}`;
    if (this.#warned.has(key) || this.#warned.has(looked) || this.#warned.size >= MAX_WARNINGS) return;
    this.#warned.add(key);
    const found = [
      advice ? StatementPlanCheck.#readBy(table ?? "", advice) : null,
      finding.scans ? `reads every row of "${finding.scans}"` : null,
      finding.sorts ? "sorts its result in a temporary table" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    const head = `${series.model}.${series.op} statement ${fingerprint}, sent by ${sentBy}, ${found}`;
    const fix = !advice
      ? "Add an index the filter and sort can use"
      : advice.emptied
        ? `If no read looks for those rows, declare the index on ${advice.emptied} in the _onSchema of "${table}" with ${advice.line}`
        : `Add to the _onSchema of "${table}": ${advice.line}`;
    if (this.#summarizes) this.#summary.set(key, `${head}. ${advice ? fix : `${text} [plan: ${planText}]`}`);
    else
      this.#logger.warn(
        `${head}: ${text} [plan: ${planText}]. ${fix}${advice?.line.endsWith(";") ? "" : ","} or list ${fingerprint} in AKAN_QUERY_PLAN_IGNORE to accept it.`,
      );
  }
}
