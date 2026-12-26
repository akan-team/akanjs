import type { RuntimeNameTable } from "../routeAnalysis/runtimeNameTable";
import { RuntimeUse, type RuntimeUseVerdict } from "../routeAnalysis/runtimeUse";
import type { ts } from "../util/typescript";

export class RuntimeUseReader {
  //? Reads as if every name a file picks at run time were written out: what those lines cost is the difference.
  assumesWritten = false;
  readonly #table: RuntimeNameTable;

  constructor(table: RuntimeNameTable) {
    this.#table = table;
  }

  of(input: { fileName: string; text: string; sourceFile: ts.SourceFile }): RuntimeUseVerdict {
    const verdict = RuntimeUse.analyze(input, this.#table);
    if (verdict.resolvable || !this.assumesWritten) return verdict;
    return { resolvable: true, ...verdict.known, constants: verdict.constants };
  }
}
