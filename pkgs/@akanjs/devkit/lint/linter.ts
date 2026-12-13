import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type BiomeSeverity = "error" | "warning" | "information" | "hint";

export interface BiomePosition {
  line: number;
  column: number;
}

export interface BiomeDiagnostic {
  severity: BiomeSeverity;
  message: string;
  category?: string;
  location?: {
    path?: string;
    start?: BiomePosition;
    end?: BiomePosition;
  };
}

export interface BiomeReport {
  summary?: {
    changed?: number;
    errors?: number;
    warnings?: number;
    infos?: number;
  };
  diagnostics?: BiomeDiagnostic[];
}

export interface BiomeCheckRun {
  stdout: string;
  stderr: string;
  exitCode: number;
}

// Biome mixes config and IO diagnostics into the report stream, and that text can carry braces of its own, so every
// `{` is tried as a start (string literals skipped) and the first candidate that parses and carries a report field wins.
export const parseBiomeReport = (output: string): BiomeReport => {
  for (let start = output.indexOf("{"); start !== -1; start = output.indexOf("{", start + 1)) {
    const end = objectEndAt(output, start);
    if (end === -1) break;
    const report = asBiomeReport(output.slice(start, end + 1));
    if (report) return report;
  }
  throw new Error(output.trim() || "No Biome JSON output");
};

const objectEndAt = (output: string, start: number): number => {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let idx = start; idx < output.length; idx += 1) {
    const char = output[idx];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return idx;
  }
  return -1;
};

const asBiomeReport = (candidate: string): BiomeReport | null => {
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    if (!("diagnostics" in parsed) && !("summary" in parsed)) return null;
    return parsed as BiomeReport;
  } catch {
    return null;
  }
};

/** Biome reads `biome.json` first and `biome.jsonc` second; only the latter may carry comments. */
const BIOME_CONFIG_FILES = ["biome.json", "biome.jsonc"] as const;

export class Linter {
  //? The package's bin is npm's `#!/usr/bin/env node` wrapper, which picks the platform binary; run through the Bun
  //? running akan, it works in an image with no Node (exit 127 otherwise). A Biome on PATH is the fallback.
  static biomeCommand(root: string): [string, ...string[]] {
    const wrapper = path.join(root, "node_modules", "@biomejs", "biome", "bin", "biome");
    return existsSync(wrapper) ? [process.execPath, wrapper] : ["biome"];
  }

  static async check({
    root,
    targets,
    configPath,
    write,
  }: {
    root: string;
    targets: string[];
    configPath: string | null;
    write: boolean;
  }): Promise<BiomeCheckRun> {
    const [biome, ...biomeArgs] = Linter.biomeCommand(root);
    const proc = Bun.spawn(
      [
        biome,
        ...biomeArgs,
        "check",
        ...(write ? ["--write"] : []),
        "--reporter=json",
        "--max-diagnostics=none",
        "--no-errors-on-unmatched",
        ...(configPath ? ["--config-path", configPath] : []),
        ...targets,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  readonly lintRoot: string;
  readonly configPath: string;

  constructor(cwdPath: string) {
    this.lintRoot = Linter.#findBiomeRootPath(cwdPath);
    this.configPath = Linter.#configPathIn(this.lintRoot) ?? path.join(this.lintRoot, "biome.json");
  }

  static #configPathIn(dir: string): string | null {
    for (const fileName of BIOME_CONFIG_FILES) {
      const configPath = path.join(dir, fileName);
      if (existsSync(configPath)) return configPath;
    }
    return null;
  }

  static #findBiomeRootPath(dir: string): string {
    if (Linter.#configPathIn(dir)) return dir;
    const parentDir = path.dirname(dir);
    if (parentDir === dir) throw new Error(`biome.json not found from ${dir}`);
    return Linter.#findBiomeRootPath(parentDir);
  }

  #toBiomePath(filePath: string): string {
    const relativePath = path.relative(this.lintRoot, filePath);
    if (!relativePath.startsWith("..") && !path.isAbsolute(relativePath)) return relativePath;
    return filePath;
  }

  #resolveFilePath(filePath: string): string {
    return path.isAbsolute(filePath) ? filePath : path.join(this.lintRoot, filePath);
  }

  // As few spawns as the command line allows: Biome's startup dominates a small file. Missing paths are dropped (a
  // template may decline a file).
  async fixFiles(filePaths: string[]): Promise<{ fixed: string[] }> {
    const resolved = filePaths.map((filePath) => this.#resolveFilePath(filePath)).filter(existsSync);
    if (resolved.length === 0) return { fixed: [] };
    const before = new Map(resolved.map((filePath) => [filePath, readFileSync(filePath, "utf8")]));
    const biomePaths = resolved.map((filePath) => this.#toBiomePath(filePath));
    for (const batch of Linter.batchArgs(biomePaths, Linter.#pathArgsBudget))
      await Linter.check({ root: this.lintRoot, targets: batch, configPath: this.configPath, write: true });
    return {
      fixed: resolved.filter((filePath) => readFileSync(filePath, "utf8") !== before.get(filePath)),
    };
  }

  //? Windows refuses a command line past 32,767 characters (ENAMETOOLONG), and a whole workspace scaffold passes it.
  static readonly #pathArgsBudget = 24_000;

  static batchArgs(args: string[], budget: number): string[][] {
    const batches: string[][] = [];
    let batch: string[] = [];
    let length = 0;
    for (const arg of args) {
      const cost = arg.length + 3;
      if (batch.length > 0 && length + cost > budget) {
        batches.push(batch);
        batch = [];
        length = 0;
      }
      batch.push(arg);
      length += cost;
    }
    if (batch.length > 0) batches.push(batch);
    return batches;
  }
}
