import { isOneOf } from "../../base/isOneOf";
import { type MigrationAction, migrationActions, type MigrationCommandResult } from "../migration/migrationCommand";
import { OpsCommandError } from "./opsCommandError";
import { OpsJobs } from "./opsJobs";

export interface MigrateJobRequest {
  id: string;
  action: MigrationAction;
  argv: string[];
}

export interface MigrateJobState {
  id: string;
  action: MigrationAction;
  /** `done`: the command answered, and `result.ok` says how its run went; `failed`: it printed no result. */
  status: "running" | "done" | "failed";
  startedAt: string;
  finishedAt?: string;
  exitCode?: number;
  result?: MigrationCommandResult;
  error?: string;
}

export interface MigrateProcessOutput {
  code: number;
  stdout: string;
  stderr: string;
}

/** `ops migrate` over the ops channel: one child at a time, its last line the job's result. */
export class MigrateJobs {
  static readonly targetPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  static readonly paramNamePattern = /^[A-Za-z][A-Za-z0-9_]*$/;
  static readonly planHashPattern = /^[0-9a-f]{64}$/;
  static readonly #unrecorded = new Set<MigrationAction>(["list", "check", "indexes"]);
  static readonly #fields = new Set(["id", "action", "target", "params", "expect", "items"]);

  readonly #jobs = new OpsJobs<MigrateJobState>("MigrateJobs", "Migrate job");
  readonly #run: (argv: string[]) => Promise<MigrateProcessOutput>;

  constructor(run: (argv: string[]) => Promise<MigrateProcessOutput>) {
    this.#run = run;
  }

  //* Every option rides as `--name=value`, so a value that starts with a dash is never read as another option.
  static requestOf(body: unknown, actor: string | undefined): MigrateJobRequest | string {
    if (!body || typeof body !== "object" || Array.isArray(body)) return "the body must be a JSON object";
    const fields = body as Record<string, unknown>;
    if ("actor" in fields) return "actor comes from the token's sub, never the body";
    const unknown = Object.keys(fields).filter((key) => !MigrateJobs.#fields.has(key));
    if (unknown.length) return `unknown fields: ${unknown.join(", ")}`;
    const { id, action, target, params = {}, expect, items } = fields;
    if (typeof id !== "string" || !OpsJobs.idPattern.test(id)) return `id must match ${OpsJobs.idPattern.source}`;
    if (!isOneOf(migrationActions, action)) return `action must be one of ${migrationActions.join(", ")}`;
    if ((action === "apply" || action === "rollback" || action === "prune-indexes") && !actor)
      return `${action} needs the token's sub, the person it runs for`;
    if (target !== undefined && (typeof target !== "string" || !MigrateJobs.targetPattern.test(target)))
      return `target must match ${MigrateJobs.targetPattern.source}`;
    if (!params || typeof params !== "object" || Array.isArray(params)) return "params must map names to strings";
    const entries = Object.entries(params);
    if (entries.some(([name, value]) => !MigrateJobs.paramNamePattern.test(name) || typeof value !== "string"))
      return "params must map names to strings";
    if (expect !== undefined && (typeof expect !== "string" || !MigrateJobs.planHashPattern.test(expect)))
      return "expect must be a planHash";
    if (items !== undefined && (typeof items !== "number" || !Number.isInteger(items) || items < 0))
      return "items must be a whole number";
    const argv = [
      action,
      ...(target ? [target] : []),
      ...entries.map(([name, value]) => `--param=${name}=${value as string}`),
      ...(expect ? [`--expect=${expect}`] : []),
      ...(items === undefined ? [] : [`--items=${items}`]),
      ...(actor && !MigrateJobs.#unrecorded.has(action) ? [`--actor=${actor}`] : []),
      "--json",
    ];
    return { id, action, argv };
  }

  get(id: string) {
    return this.#jobs.get(id);
  }

  start(request: MigrateJobRequest): MigrateJobState | "busy" | "exists" {
    const job: MigrateJobState = {
      id: request.id,
      action: request.action,
      status: "running",
      startedAt: new Date().toISOString(),
    };
    return this.#jobs.start(job, (running) => this.#execute(running, request.argv));
  }

  async idle() {
    await this.#jobs.idle();
  }

  async #execute(job: MigrateJobState, argv: string[]) {
    const { code, stdout, stderr } = await this.#run(argv);
    const result = MigrateJobs.#resultOf(stdout);
    if (!result)
      throw new OpsCommandError(
        "noMigrateResult",
        MigrateJobs.#lastLine(stderr) || `ops migrate exited with ${code} and printed no result`,
      );
    job.exitCode = code;
    job.result = result;
    job.status = "done";
  }

  static #resultOf(stdout: string): MigrationCommandResult | null {
    try {
      const result = JSON.parse(MigrateJobs.#lastLine(stdout)) as unknown;
      if (!result || typeof result !== "object" || typeof (result as { ok?: unknown }).ok !== "boolean") return null;
      return result as MigrationCommandResult;
    } catch {
      return null;
    }
  }

  static #lastLine(text: string) {
    return text.trim().split("\n").at(-1)?.trim() ?? "";
  }
}
