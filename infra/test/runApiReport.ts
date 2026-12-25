import { rm } from "node:fs/promises";
import path from "node:path";
import { type ApiName, ApiNames } from "@akanjs/devkit/apiReport/apiNames";
import { ApiNameUse } from "@akanjs/devkit/apiReport/apiNameUse";
import { ApiReport } from "@akanjs/devkit/apiReport/apiReport";
import { type ApiBreak, ApiReportDiff } from "@akanjs/devkit/apiReport/apiReportDiff";
import { ApiReportPolicy } from "@akanjs/devkit/apiReport/apiReportPolicy";

interface ApiReportArgs {
  check: boolean;
  names: boolean;
  base: string | null;
}

/**
 * The public API of the akanjs package, one report per entry point under api-report/akanjs.
 *
 *   bun run api:report                  rewrite the reports from the source
 *   bun run api:report --check          exit 1 when the committed reports differ from what the source declares, or
 *                                       mark a name `@internal` that an app author can meet
 *   bun run api:report --names          list the exports that no page or guide names, no app, library or scaffold
 *                                       here writes, no public name states, and no `@internal` marks
 *   bun run api:report --base <ref>     exit 1 when an export was removed or changed since <ref> and neither a
 *                                       changeset added since then bumps akanjs by minor or major nor the branch
 *                                       releases such a version of it (also --base=<ref>). A change that removes no
 *                                       export passes under a patch whose changeset has an `API-compatible:` line,
 *                                       and any change under a patch whose changeset has an `API-breaking:` line.
 *                                       A changed `@internal` name needs neither. A new name the list above would
 *                                       hold exits 1 too
 */
class ApiReportRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #packageName = "akanjs";
  static readonly #policy = new ApiReportPolicy(
    ApiReportRun.#root,
    path.join("api-report", ApiReportRun.#packageName),
    ApiReportRun.#packageName,
  );
  static readonly #rule =
    "A removed export or a changed declaration needs a changeset that bumps akanjs by `minor` and says how to upgrade, a `patch` with an `API-breaking: <how to upgrade>` line, or, when no export is removed and existing code keeps compiling, a `patch` with an `API-compatible: <why>` line (pkgs/akanjs/CONTRIBUTING.md).";

  async run(args: string[]) {
    const options = ApiReportRun.#optionsOf(args);
    if (typeof options === "string") {
      console.info(`[api-report] ${options} Run it with no flag, --check, --names, or --base <ref>.`);
      return 1;
    }
    if (options.names) return await this.#listNames();
    if (options.base !== null)
      return Math.max(await this.#checkPolicy(options.base), await this.#checkNewNames(options.base));
    const startedAt = performance.now();
    const generated = await ApiReport.generate(path.join(ApiReportRun.#root, "pkgs", ApiReportRun.#packageName));
    const committed = await ApiReportRun.#policy.readReports();
    const drift = ApiReportDiff.drift(committed, generated);
    const elapsed = `${((performance.now() - startedAt) / 1000).toFixed(1)}s`;
    const reportDir = ApiReportRun.#policy.reportDir;
    if (options.check) {
      if (!ApiReportDiff.hasDrift(drift)) {
        console.info(`[api-report] ${generated.size} reports match the source (${elapsed})`);
        return await this.#checkMarks(generated);
      }
      for (const file of [...drift.changed, ...drift.added, ...drift.removed])
        console.info(`[api-report] differs: ${reportDir}/${file}`);
      ApiReportRun.#printBreaks(ApiReportDiff.breaks(committed, generated), ApiReportRun.#rule);
      console.info("[api-report] Run `bun run api:report` and commit the result.");
      return 1;
    }
    for (const file of drift.removed) await rm(path.join(ApiReportRun.#root, reportDir, file));
    for (const file of [...drift.changed, ...drift.added])
      await Bun.write(path.join(ApiReportRun.#root, reportDir, file), generated.get(file) ?? "");
    const written = drift.changed.length + drift.added.length + drift.removed.length;
    console.info(`[api-report] ${generated.size} reports, ${written} rewritten (${elapsed})`);
    ApiReportRun.#printBreaks(ApiReportDiff.breaks(committed, generated), ApiReportRun.#rule);
    return 0;
  }

  static #optionsOf(args: string[]): ApiReportArgs | string {
    let check = false;
    let names = false;
    let base: string | null = null;
    for (let idx = 0; idx < args.length; idx++) {
      const arg = args[idx] ?? "";
      if (arg === "--check") check = true;
      else if (arg === "--names") names = true;
      else if (arg === "--base" || arg.startsWith("--base=")) {
        base = arg === "--base" ? (args[++idx] ?? "") : arg.slice("--base=".length);
        if (!base || base.startsWith("-")) return "--base takes a git ref, such as origin/main.";
      } else return `Unknown argument: ${arg}.`;
    }
    if ([check, names, base !== null].filter(Boolean).length > 1)
      return "--check, --names and --base cannot be combined.";
    return { check, names, base };
  }

  async #checkPolicy(base: string) {
    const verdict = await ApiReportRun.#policy.check(base);
    if (!verdict) {
      console.info(`[api-report] ${base} names no commit with a merge base here; fetch it first.`);
      return 1;
    }
    if (!verdict.breaks.length) {
      console.info(`[api-report] no export removed or changed since ${base}`);
      return 0;
    }
    const allowed = verdict.bumped
      ? "A changeset added on this branch bumps akanjs by minor or major."
      : verdict.compatible
        ? `No export is removed, and a changeset added on this branch says why existing code keeps compiling: ${verdict.compatible}`
        : verdict.breaking
          ? `A changeset added on this branch breaks the API on purpose and says how to upgrade: ${verdict.breaking}`
          : verdict.released &&
            `This branch releases akanjs ${verdict.released}, and its changelog entry holds the upgrade notes.`;
    ApiReportRun.#printBreaks(verdict.breaks, allowed || ApiReportRun.#rule);
    return allowed ? 0 : 1;
  }

  async #listNames() {
    const use = await ApiNameUse.read(ApiReportRun.#root, ApiReportRun.#packageName);
    const names = new ApiNames(await ApiReportRun.#policy.readReports()).unexplained(use);
    ApiReportRun.#printNames(names);
    console.info(`[api-report] ${names.length} exports are neither marked @internal nor explained`);
    return 0;
  }

  async #checkMarks(reports: ReadonlyMap<string, string>) {
    const use = await ApiNameUse.read(ApiReportRun.#root, ApiReportRun.#packageName);
    const conflicts = new ApiNames(reports).conflicts(use);
    for (const { report, name, why } of conflicts)
      console.info(`[api-report] marked @internal, but ${why}: ${name} (${report})`);
    if (conflicts.length)
      console.info("[api-report] Take the mark off, or keep the name out of there (pkgs/akanjs/CONTRIBUTING.md).");
    return conflicts.length ? 1 : 0;
  }

  async #checkNewNames(base: string) {
    const use = await ApiNameUse.read(ApiReportRun.#root, ApiReportRun.#packageName);
    const names = await ApiReportRun.#policy.unexplainedSince(base, use);
    if (!names?.length) return 0;
    ApiReportRun.#printNames(names);
    console.info(
      "[api-report] New, and nothing says who they are for: name them on a docs page or mark the declaration `/** @internal */` (pkgs/akanjs/CONTRIBUTING.md).",
    );
    return 1;
  }

  static #printNames(names: ApiName[]) {
    for (const [report, own] of Map.groupBy(names, (name) => name.report))
      console.info(`[api-report] ${report}: ${own.map(({ name }) => name).join(", ")}`);
  }

  static #printBreaks(breaks: ApiBreak[], note: string) {
    if (!breaks.length) return;
    for (const { report, name, kind, before, after } of breaks) {
      console.info(`[api-report] ${kind}: ${name} (${report})`);
      if (before !== undefined && after !== undefined)
        console.info([ApiReportRun.#indent(before, "  - "), ApiReportRun.#indent(after, "  + ")].join("\n"));
    }
    console.info(`[api-report] ${note}`);
  }

  static #indent(block: string, prefix: string) {
    return block
      .split("\n")
      .map((line) => `${prefix}${line}`)
      .join("\n");
  }
}

process.exit(await new ApiReportRun().run(process.argv.slice(2)));
