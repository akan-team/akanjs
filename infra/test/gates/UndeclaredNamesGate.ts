import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Gate, GateRow, Measurements } from "./gate";

interface LintReport {
  number_of_files: number;
  diagnostics: { message: string; filename: string; labels: { span: { offset: number; line: number } }[] }[];
}

/**
 * The names a built script uses that it neither declares nor imports and the browser does not have. Such a script
 * parses and loads, and fails only once a page reaches the line. Reads the scripts of every app in `dist/apps`.
 */
export class UndeclaredNamesGate implements Gate {
  readonly name = "undeclared-names";
  readonly recordsBaseline = false;
  static readonly #scripts = ["csr/**/*.js", ".akan/artifact/client/**/*.js"].map((pattern) => new Bun.Glob(pattern));
  //? Set before a script asks: by the page's own first scripts, and `google` by the maps script a map waits for.
  static readonly #setByPage = ["process", "__webpack_require__", "__webpack_chunk_load__", "google"];
  //? Every browser has it; the list `env` stands for does not.
  static readonly #unlisted = ["WebKitCSSMatrix"];
  //? Libraries ask for these with `typeof` or inside a `try`, some of them at a line of its own the rule cannot follow.
  static readonly #askedFor = [
    "define",
    "require",
    "global",
    "Buffer",
    "setImmediate",
    "GestureEvent",
    "WorkerGlobalScope",
    "__REACT_DEVTOOLS_GLOBAL_HOOK__",
  ];
  static readonly #config = {
    plugins: [],
    categories: { correctness: "off" },
    env: { browser: true, es2024: true },
    globals: Object.fromEntries(
      [...UndeclaredNamesGate.#setByPage, ...UndeclaredNamesGate.#unlisted, ...UndeclaredNamesGate.#askedFor].map(
        (name) => [name, "readonly"],
      ),
    ),
    rules: { "no-undef": "error" },
  };
  readonly #appsDir: string;
  readonly #places = new Map<string, string[]>();

  constructor(root: string) {
    this.#appsDir = path.join(root, "dist", "apps");
  }

  async measure(): Promise<Measurements> {
    const measured: Measurements = {};
    for (const app of (await readdir(this.#appsDir).catch(() => [])).toSorted()) {
      const places = await this.#read(path.join(this.#appsDir, app));
      if (!places) continue;
      this.#places.set(app, places);
      measured[app] = places.length;
    }
    if (this.#places.size === 0)
      throw new Error(`${this.#appsDir} has no built app: run \`bun run akan build minimal\` first, or pass --build`);
    return measured;
  }

  /** Each undeclared name of the app's scripts, with the first place that uses it; null for an app with no script. */
  async #read(appDir: string): Promise<string[] | null> {
    //? `bun lint` skips a git-ignored folder such as `dist`, `--no-ignore` or not, and says nothing.
    const copy = await mkdtemp(path.join(tmpdir(), "undeclared-names-"));
    try {
      let count = 0;
      for (const scripts of UndeclaredNamesGate.#scripts)
        for await (const file of scripts.scan({ cwd: appDir, dot: true })) {
          await cp(path.join(appDir, file), path.join(copy, "scripts", file.replace(/^\./, "")));
          count++;
        }
      if (count === 0) return null;
      await Bun.write(path.join(copy, "names.json"), JSON.stringify(UndeclaredNamesGate.#config));
      const report = await UndeclaredNamesGate.#lint(copy);
      if (report.number_of_files !== count)
        throw new Error(`bun lint read ${report.number_of_files} of the ${count} scripts of ${appDir}`);
      const byName = Map.groupBy(report.diagnostics, ({ message }) => message);
      return await Promise.all([...byName.values()].map((found) => UndeclaredNamesGate.#placeOf(copy, found)));
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  }

  static async #lint(cwd: string): Promise<LintReport> {
    const args = ["lint", "--no-script", "--no-inline-config", "--config", "names.json", "--format", "json", "scripts"];
    const { stdout, stderr } = await Bun.$`${process.execPath} ${args}`.cwd(cwd).quiet().nothrow();
    try {
      return JSON.parse(stdout.toString()) as LintReport;
    } catch {
      throw new Error(`bun lint gave no report: ${stderr.toString().slice(0, 500)}`);
    }
  }

  static async #placeOf(cwd: string, [first, ...more]: LintReport["diagnostics"]): Promise<string> {
    if (!first) return "";
    const { offset, line } = first.labels[0]?.span ?? { offset: 0, line: 0 };
    const around = Bun.file(path.join(cwd, first.filename)).slice(Math.max(0, offset - 40), offset + 60);
    const code = (await around.text()).replaceAll("\n", " ");
    return `${path.basename(first.filename)}:${line} ${first.message} ${more.length + 1} in all: ${code}`;
  }

  check(measured: Measurements): GateRow[] {
    return Object.entries(measured).map(([metric, value]) => {
      const note = this.#places.get(metric)?.join("\n         ");
      return { metric, value, baseline: null, limit: 0, unit: "count", note: note || undefined };
    });
  }
}
