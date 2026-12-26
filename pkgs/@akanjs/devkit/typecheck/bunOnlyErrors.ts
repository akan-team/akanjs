import { CliError } from "../util/cliError";
import { BunCheckOutput } from "./bunCheckOutput";
import type { TypecheckRecord } from "./typeChecker";

export class BunOnlyErrors {
  static readonly refusedFrom = "4.1";
  static readonly wayBack = 'or keep TypeScript 6 with "akan": { "typechecker": "tsc" } in the root package.json';

  static of(records: TypecheckRecord[]): TypecheckRecord[] {
    return records
      .filter(({ severity }) => severity === "error")
      .map((record) => ({ ...record, severity: "warning" as const }));
  }

  static unfinished(error: unknown): TypecheckRecord {
    return {
      file: null,
      line: 0,
      col: 0,
      code: "bun-check",
      severity: "error",
      message: CliError.messageOf(error),
    };
  }

  static notice(records: TypecheckRecord[]) {
    return [
      `tsc passes here, and \`bun check\`, which follows TypeScript 7, does not. From ${BunOnlyErrors.refusedFrom} on these fail the check:`,
      BunCheckOutput.print(records),
      `Mend them, ${BunOnlyErrors.wayBack}.`,
    ].join("\n");
  }
}
