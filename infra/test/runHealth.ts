import path from "node:path";
import { WorkspaceSourceFiles } from "@akanjs/devkit/quality/workspaceSourceFiles";
import { type HealthFile, HealthRecord } from "./health/HealthRecord";
import { type HealthKind, healthKinds, type HealthPlace, HealthScan } from "./health/HealthScan";

interface HealthArgs {
  check: boolean;
  tidy: boolean;
  base?: string;
  why?: string;
}

/**
 * The unchecked casts, lint suppressions, skipped tests, circular imports, and waits and time claims in tests of each
 * package, against infra/test/health/record.txt, which only shrinks.
 *
 *   bun run health                   exit 1 when a package holds more than it is recorded for, and lower the record
 *                                    to what the source holds now
 *   bun run health --raise "<why>"   record a number that rose, on purpose and with the reason beside it
 *   bun run health --tidy            drop the paths that hold nothing any more; for a moment with few branches open
 *   bun run health --check           write nothing
 *   bun run health --check --base <ref>
 *                                    also exit 1 when a file changed since <ref> is recorded with another count than
 *                                    it holds: the branch that changed the count is the one to record it
 */
class HealthRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #recordPath = path.join(import.meta.dir, "health", "record.txt");
  static readonly #recordName = path.relative(HealthRun.#root, HealthRun.#recordPath).replaceAll(path.sep, "/");
  static readonly #names: { [kind in HealthKind]: string } = {
    casts: "unchecked casts (`as unknown as`, `as any`, `as never`, `!`)",
    suppressions: "suppressions of the linter or the type checker",
    skips: "skipped tests (`.skip`, `.todo`, `.failing`)",
    cycles: "imports that lead back to their own file",
    waits: "waits in tests that go on when what they wait for never came",
    clocks: "claims in tests on how long something took",
  };
  static readonly #lower: { [kind in HealthKind]: string } = {
    casts:
      "Give the value a type the compiler can follow: a type guard, a generic, or an early return for the null case.",
    suppressions: "Change the code so the rule has nothing to report.",
    skips:
      "Let the test run, or delete it. One that needs a platform or a service takes `skipIf`, which is not counted.",
    cycles: "Move what both files need into a third one, or import only the type.",
    waits:
      "Let the wait throw at its end and name what never came, as `until` of `akanjs/test` does. A test that goes on fails further down, or passes without having seen it.",
    clocks:
      "Set the clock and move it (`setSystemTime`, `jest.useFakeTimers`, a clock the code is given), or count the steps, calls or turns. A time says how busy the machine was.",
  };

  async run(args: string[]) {
    const options = HealthRun.#optionsOf(args);
    if (typeof options === "string") {
      console.info(`[health] ${options} Run it with no flag, --raise "<why>", --tidy, or --check [--base <ref>].`);
      return 1;
    }
    const startedAt = performance.now();
    const places = await new HealthScan(new WorkspaceSourceFiles(HealthRun.#root)).places();
    const recordFile = Bun.file(HealthRun.#recordPath);
    const text = (await recordFile.exists()) ? await recordFile.text() : "";
    const record = HealthRecord.parse(text);
    HealthRun.#printTotals(record, places);
    const risen = options.why ? [] : record.risen(places);
    HealthRun.#printRisen(record, places, risen);
    const behind = options.base ? await HealthRun.#behindOnBranch(record.behind(places), options.base) : [];
    for (const { file, kind, recorded, places: held } of behind)
      console.info(`[health] ${file} holds ${held.length} of ${kind}, recorded ${recorded}`);
    if (behind.length) console.info(`[health] Run \`bun run health\` and commit ${HealthRun.#recordName}.`);
    if (!options.check) await HealthRun.#write(text, record.rewritten(places, options));
    console.info(`[health] ${risen.length || behind.length ? "failed" : "ok"} (${HealthRun.#secondsSince(startedAt)})`);
    return risen.length || behind.length ? 1 : 0;
  }

  static #optionsOf(args: string[]): HealthArgs | string {
    const options: HealthArgs = { check: false, tidy: false };
    for (let idx = 0; idx < args.length; idx++) {
      const arg = args[idx] ?? "";
      if (arg === "--check") options.check = true;
      else if (arg === "--tidy") options.tidy = true;
      else if (arg === "--base" || arg === "--raise") {
        const value = args[++idx]?.trim() ?? "";
        if (!value || value.startsWith("-") || value.includes("\n"))
          return arg === "--base"
            ? "--base takes a git ref, such as origin/main."
            : "--raise takes the reason, on one line and in quotes.";
        if (arg === "--base") options.base = value;
        else options.why = value;
      } else return `Unknown argument: ${arg}.`;
    }
    if (options.check && (options.why || options.tidy)) return "--check writes nothing.";
    if (options.base && !options.check) return "--base goes with --check.";
    return options;
  }

  static async #behindOnBranch(behind: HealthFile[], base: string) {
    const proc = Bun.spawn(["git", "diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`], {
      cwd: HealthRun.#root,
      stdout: "pipe",
      stderr: "inherit",
    });
    const changed = new Set((await new Response(proc.stdout).text()).split("\0"));
    if ((await proc.exited) !== 0) throw new Error(`git could not compare this branch with ${base}`);
    return behind.filter(({ file }) => changed.has(file));
  }

  static async #write(text: string, record: HealthRecord) {
    const next = record.toString();
    if (next === text) return;
    await Bun.write(HealthRun.#recordPath, next);
    console.info(`[health] rewrote ${HealthRun.#recordName}; commit it`);
  }

  static #printTotals(record: HealthRecord, places: HealthPlace[]) {
    const totals = record.totals(places);
    const packages = [...new Set(totals.map((total) => total.package))].sort();
    const cell = (counts: { count: number; recorded: number }[]) => {
      const sum = (key: "count" | "recorded") => counts.reduce((total, each) => total + each[key], 0);
      const by = sum("count") - sum("recorded");
      return `${sum("count")}${by ? ` (${by > 0 ? "+" : ""}${by})` : ""}`.padStart(14);
    };
    const row = (name: string, own: (kind: HealthKind) => string) =>
      console.info(`${name.padEnd(28)}${healthKinds.map(own).join("")}`);
    row("", (kind) => kind.padStart(14));
    for (const name of packages)
      row(name, (kind) => cell(totals.filter((total) => total.package === name && total.kind === kind)));
    row("total", (kind) => cell(totals.filter((total) => total.kind === kind)));
  }

  static #printRisen(record: HealthRecord, places: HealthPlace[], risen: HealthFile[]) {
    if (!risen.length) return;
    for (const { package: name, kind, count, recorded } of record.totals(places)) {
      if (count <= recorded) continue;
      console.info(`\n[health] ${name} holds ${count} ${HealthRun.#names[kind]}, and ${recorded} are recorded.`);
      for (const held of risen.filter((each) => each.kind === kind && each.file.startsWith(`${name}/`))) {
        console.info(`  ${held.file} holds ${held.places.length}, recorded ${held.recorded}`);
        for (const { line, what } of held.places) console.info(`    ${held.file}:${line}  ${what}`);
      }
      console.info(`  ${HealthRun.#lower[kind]}`);
    }
    console.info(
      `\n[health] To keep a number that rose, run \`bun run health --raise "<why>"\` and commit ${HealthRun.#recordName}: the reason goes beside the count, for the reviewer to read.`,
    );
  }

  static #secondsSince(startedAt: number) {
    return `${((performance.now() - startedAt) / 1000).toFixed(1)}s`;
  }
}

process.exit(await new HealthRun().run(process.argv.slice(2)));
