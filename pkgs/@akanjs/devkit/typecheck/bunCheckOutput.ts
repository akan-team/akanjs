import path from "node:path";
import { WithheldEnvFile } from "../lint/withheldEnvFile";
import type { TypecheckRecord } from "./typeChecker";

export interface BunCheckReading {
  records: TypecheckRecord[];
  summary: string[];
}

export class BunCheckOutput {
  static readonly #located = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/;
  static readonly #global = /^(error|warning) (TS\d+): (.*)$/;

  //? `bun check` prints paths from its realpath `cwd`, so a symlinked root (macOS `/var`) comes back as `../…`.
  static read(output: string, root: string, cwd = root): BunCheckReading {
    const records: TypecheckRecord[] = [];
    const summary: string[] = [];
    let open: TypecheckRecord | null = null;
    for (const line of output.split(/\r?\n/)) {
      const record = BunCheckOutput.#recordOf(line, root, cwd);
      if (record) {
        records.push(record);
        open = record;
      } else if (open && /^\s+\S/.test(line)) {
        if (!WithheldEnvFile.isEnvFile(open.file ?? undefined)) open.message += `\n${line}`;
      } else {
        open = null;
        if (line.trim()) summary.push(line);
      }
    }
    return { records: BunCheckOutput.#unique(records), summary };
  }

  static print(records: TypecheckRecord[]) {
    return records
      .map(
        ({ file, line, col, severity, code, message }) =>
          `${file ? `${file}:${line}:${col} - ` : ""}${severity} ${code}: ${message}\n`,
      )
      .join("\n");
  }

  static #recordOf(line: string, root: string, cwd: string): TypecheckRecord | null {
    const located = line.match(BunCheckOutput.#located);
    if (located) {
      const [, printed = "", row, column, severity, code = "", message = ""] = located;
      const file = BunCheckOutput.#fileOf(printed, root, cwd);
      return {
        file,
        line: Number(row),
        col: Number(column),
        code,
        severity: severity === "warning" ? "warning" : "error",
        message: WithheldEnvFile.isEnvFile(file) ? WithheldEnvFile.note : message,
      };
    }
    const [, severity, code, message = ""] = line.match(BunCheckOutput.#global) ?? [];
    if (!code) return null;
    return { file: null, line: 0, col: 0, code, severity: severity === "warning" ? "warning" : "error", message };
  }

  static #fileOf(printed: string, root: string, cwd: string) {
    const absolute = path.resolve(cwd, printed);
    const inside = [root, cwd]
      .map((base) => path.relative(base, absolute))
      .find((relative) => !relative.startsWith("..") && !path.isAbsolute(relative));
    return (inside ?? path.relative(root, absolute)).split(path.sep).join("/");
  }

  static #unique(records: TypecheckRecord[]) {
    const seen = new Set<string>();
    return records.filter((record) => {
      const key = JSON.stringify(record);
      return !seen.has(key) && seen.add(key);
    });
  }
}
