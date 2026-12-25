import path from "node:path";
import type { BrowserVersions } from "@akanjs/devkit/frontendBuild/browserFloor";
import { BuiltInScan, type BuiltInUse } from "./BuiltInScan";

/** A use that is guarded where the scan cannot see it. `within` is text of the function around it that minifying keeps. */
export interface AllowedUse {
  name: string;
  file?: string;
  within?: string;
  reason: string;
}

const browsers = [
  ["Safari", "safari"],
  ["Chrome", "chrome"],
  ["Firefox", "firefox"],
] as const;

export class FloorReport {
  readonly #matched = new Set<AllowedUse>();
  readonly #scans: { label: string; files: number; uses: BuiltInUse[] }[] = [];

  constructor(
    private readonly floor: BrowserVersions,
    private readonly allowed: AllowedUse[],
  ) {}

  scan(label: string, texts: ReadonlyMap<string, string>) {
    const uses = BuiltInScan.unguarded(texts, this.floor).filter((use) => !this.#isAllowed(use));
    this.#scans.push({ label, files: texts.size, uses });
  }

  //? Every entry is tried, so one that a wider entry covers as well is not reported as matching nothing.
  #isAllowed(use: BuiltInUse) {
    const matching = this.allowed.filter(
      ({ name, file, within }) =>
        (name === use.name || name === "*") &&
        (!file || use.file.endsWith(file)) &&
        (!within || use.within.includes(within)),
    );
    for (const entry of matching) this.#matched.add(entry);
    return matching.length > 0;
  }

  #unmatched(isWhole: boolean) {
    return isWhole ? this.allowed.filter((entry) => !this.#matched.has(entry)) : [];
  }

  isFailed({ isWhole }: { isWhole: boolean }) {
    return this.#scans.some(({ uses }) => uses.length) || this.#unmatched(isWhole).length > 0;
  }

  lines({ isWhole }: { isWhole: boolean }): string[] {
    const { floor } = this;
    const lines = [`[floor] ${browsers.map(([label, key]) => `${label} ${floor[key]}`).join(", ")}`];
    for (const { label, files, uses } of this.#scans) {
      lines.push(`  ${uses.length ? "FAIL" : "ok  "} ${label}: ${files} script(s), ${uses.length} newer built-in(s)`);
      for (const { name, since, file, near } of uses)
        lines.push(
          `       ${name} (${this.#lacking(since)}) in ${path.relative(process.cwd(), file)}`,
          `         …${near}…`,
        );
    }
    if (this.#scans.some(({ uses }) => uses.length))
      lines.push(
        '  Write it with what each of these browsers has, or ask for it first: typeof x.y === "function".',
        "  A use guarded where this scan cannot see it goes into infra/test/browserFloor/allowlist.json with the reason.",
      );
    for (const entry of this.#unmatched(isWhole))
      lines.push(
        `  FAIL allowlist.json: no use matches ${entry.name} ${entry.within ?? entry.file ?? ""}; remove the entry`,
      );
    return lines;
  }

  #lacking(since: BrowserVersions) {
    return browsers
      .filter(([, key]) => since[key] > this.floor[key])
      .map(([label, key]) => (Number.isFinite(since[key]) ? `${label} from ${since[key]}` : `not in ${label}`))
      .join(", ");
  }
}
