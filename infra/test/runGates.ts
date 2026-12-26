import path from "node:path";
import { BaseBuild } from "./gates/BaseBuild";
import { BundleSizeGate } from "./gates/BundleSizeGate";
import type { Gate, GateReference, GateRow, Measurements } from "./gates/gate";
import { HeapGate } from "./gates/HeapGate";
import { PageSizeGate } from "./gates/PageSizeGate";
import { ScalingGate } from "./gates/ScalingGate";
import { TypePerfGate } from "./gates/TypePerfGate";
import { UndeclaredNamesGate } from "./gates/UndeclaredNamesGate";
import { GrowthNotes } from "./growth/GrowthNotes";

/**
 * Regression gates that a unit test cannot hold: how much work the type checker does on `apps/minimal`, the bytes its
 * build ships, what each page of it and of the docs site loads, names no script declares, whether boot stays linear in
 * the number of modules, and whether a signal call leaks.
 *
 *   bun run testGates                       every gate, against infra/test/gates/baselines.json
 *   bun run testGates --only=type,bundle    some of them (type, bundle, pages, names, scaling, heap)
 *   bun run testGates --build               build the apps before the bundle, pages and names gates
 *   bun run testGates --base=<ref>          hold the bundle and the pages against the commit this branch left <ref> at,
 *                                           which is built in local/gate-base
 *   bun run testGates --update              record this run's type, bundle and page numbers as the new baseline
 *
 * Exits non-zero when a metric passes its limit. A size a branch raises on purpose has a line in one of its commit
 * messages, `Grows: server.js by 12 KB: <why>`; the baseline bounds what all branches add up to.
 */
class GateRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #baselinePath = path.join(import.meta.dir, "gates", "baselines.json");
  //? A fresh clone has nothing `akan sync` writes, and two gates read some of it: an app's entries, a library's barrel.
  static readonly #generated = new Map([
    ["type", { scope: "minimal", file: "apps/minimal/client.ts" }],
    ["heap", { scope: "shared", file: "libs/shared/srvkit/index.ts" }],
  ]);
  readonly #only: Set<string> | null;
  readonly #build: boolean;
  readonly #update: boolean;
  readonly #base: string | undefined;

  constructor(args: string[]) {
    const only = args.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
    this.#only = only ? new Set(only.split(",")) : null;
    this.#build = args.includes("--build");
    this.#update = args.includes("--update");
    this.#base = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length);
  }

  static #sizeGates(root: string): [string, Gate][] {
    return [
      ["bundle", new BundleSizeGate(root)],
      ["pages", new PageSizeGate(root)],
    ];
  }

  #gates(): [string, Gate][] {
    const all: [string, Gate][] = [
      ["type", new TypePerfGate(GateRun.#root)],
      ...GateRun.#sizeGates(GateRun.#root),
      ["names", new UndeclaredNamesGate(GateRun.#root)],
      ["scaling", new ScalingGate(GateRun.#root)],
      ["heap", new HeapGate(GateRun.#root)],
    ];
    return all.filter(([key]) => !this.#only || this.#only.has(key));
  }

  static #format(value: number, unit: GateRow["unit"]) {
    if (unit === "ratio") return value.toFixed(2);
    if (unit === "ms") return `${Math.round(value)}ms`;
    if (unit === "bytes") {
      if (value >= 10_240) return `${(value / 1024).toFixed(1)}KB`;
      return value >= 10 ? `${Math.round(value)}B` : `${value.toFixed(2)}B`;
    }
    return String(Math.round(value));
  }

  static async #akan(...args: string[]) {
    const proc = Bun.spawn(["bun", "run", "akan", ...args], {
      cwd: GateRun.#root,
      env: { ...process.env, AKAN_BUILD_METAFILE: "1" },
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await proc.exited) !== 0) throw new Error(`akan ${args.join(" ")} failed`);
  }

  async #generateMissing() {
    for (const [key] of this.#gates()) {
      const generated = GateRun.#generated.get(key);
      if (generated && !(await Bun.file(path.join(GateRun.#root, generated.file)).exists()))
        await GateRun.#akan("sync", generated.scope);
    }
  }

  #appsToBuild() {
    const wants = (gate: string) => !this.#only || this.#only.has(gate);
    if (wants("pages")) return PageSizeGate.apps;
    return wants("bundle") || wants("names") ? ["minimal"] : [];
  }

  async #baseOf(): Promise<Map<string, GateReference["base"]>> {
    const wanted = GateRun.#sizeGates(GateRun.#root).filter(([key]) => !this.#only || this.#only.has(key));
    if (!this.#base || !wanted.length) return new Map();
    const apps = wanted.some(([key]) => key === "pages") ? PageSizeGate.apps : ["minimal"];
    const { root, sha } = await BaseBuild.of(GateRun.#root, this.#base, apps);
    const notes = await GrowthNotes.since(GateRun.#root, sha);
    const measured = GateRun.#sizeGates(root)
      .filter(([key]) => wanted.some(([name]) => name === key))
      .map(async ([, gate]) => [gate.name, { measured: await gate.measure(), notes }] as const);
    return new Map(await Promise.all(measured));
  }

  static #printRow(row: GateRow, over: boolean) {
    const baseline =
      row.baseline === null ? "" : `  ${row.from ?? "baseline"} ${GateRun.#format(row.baseline, row.unit)}`;
    const limit = row.limit === null ? "" : `  limit ${GateRun.#format(row.limit, row.unit)}`;
    const note = row.note ? `  (${row.note})` : "";
    console.info(
      `  ${over ? "FAIL" : "ok  "} ${row.metric.padEnd(28)} ${GateRun.#format(row.value, row.unit).padStart(10)}${baseline}${limit}${note}`,
    );
  }

  static #printCures(rows: GateRow[]) {
    const lines = [...Map.groupBy(rows, ({ metric, grows = metric }) => grows)].flatMap(([grows, own]) => {
      const added = own.flatMap(({ from, value, baseline }) => (from === "base" ? [value - (baseline ?? 0)] : []));
      const unit = own[0]?.unit === "count" ? "files" : "KB";
      return added.length ? [`  ${GrowthNotes.example(grows, Math.max(...added), unit)}`] : [];
    });
    if (lines.length)
      console.info(
        `\nWhat this branch adds is over the limit. Shrink it, or say why on a line of a commit message:\n${lines.join("\n")}`,
      );
    if (rows.some(({ from, baseline }) => !from && baseline !== null))
      console.info("\nA number is past its recorded baseline: lower it, or record all of them with --update.");
  }

  async run() {
    const baselineFile = Bun.file(GateRun.#baselinePath);
    const baselines = ((await baselineFile.exists()) ? await baselineFile.json() : {}) as Record<string, Measurements>;
    await this.#generateMissing();
    if (this.#build) for (const app of this.#appsToBuild()) await GateRun.#akan("build", app);
    const base = await this.#baseOf();
    const failed: GateRow[] = [];
    for (const [, gate] of this.#gates()) {
      const measured = await gate.measure();
      const rows = gate.check(measured, { recorded: baselines[gate.name], base: base.get(gate.name) });
      console.info(`\n${gate.name}`);
      for (const row of rows) {
        const over = row.limit !== null && row.value > row.limit;
        if (over && !this.#update) failed.push(row);
        GateRun.#printRow(row, over);
        if (over && gate instanceof BundleSizeGate)
          for (const { input, bytes } of await gate.contributors(row.metric))
            console.info(`         ${GateRun.#format(bytes, "bytes").padStart(10)}  ${input}`);
      }
      if (this.#update && gate.toRecord) baselines[gate.name] = gate.toRecord(measured);
    }
    if (this.#update) {
      await Bun.write(GateRun.#baselinePath, `${JSON.stringify(baselines, null, 2)}\n`);
      console.info(`\nrecorded ${path.relative(GateRun.#root, GateRun.#baselinePath)}`);
    }
    GateRun.#printCures(failed);
    if (failed.length) process.exit(1);
  }
}

await new GateRun(process.argv.slice(2)).run();
