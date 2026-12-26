interface SelftestResult {
  name: string;
  ok: boolean;
  detail?: string;
}

/**
 * The report the native sample app's self-test logs in base64 parts (`akan-native test` reads the same lines), taken
 * from the output of an app that was started from an installed package.
 */
export class SelftestReport {
  static readonly #part = /AKAN_NATIVE_SELFTEST_PART (\d+)\/(\d+) ([A-Za-z0-9+/=]+)/;
  static readonly #packageCheck = "updates of a package (UP-1)";

  readonly #results: SelftestResult[] | null;

  constructor(output: string) {
    const parts = new Map<number, string>();
    let total = 0;
    for (const line of output.split("\n")) {
      const [, part, of, chunk] = SelftestReport.#part.exec(line) ?? [];
      if (!chunk) continue;
      parts.set(Number(part), chunk);
      total = Number(of);
    }
    if (!total || parts.size !== total) {
      this.#results = null;
      return;
    }
    const encoded = [...parts].sort(([a], [b]) => a - b).map(([, chunk]) => chunk);
    const report = JSON.parse(Buffer.from(encoded.join(""), "base64").toString("utf8")) as {
      results: SelftestResult[];
    };
    this.#results = report.results;
  }

  static withoutParts(output: string): string[] {
    return output.split("\n").filter((line) => !SelftestReport.#part.test(line));
  }

  get isWhole(): boolean {
    return this.#results !== null;
  }

  print() {
    for (const { name, ok, detail } of this.#results ?? [])
      console.info(`  ${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
    if (this.#results) console.info(`  ${this.#results.filter(({ ok }) => ok).length}/${this.#results.length}`);
  }

  /** What is wrong for an app installed from a `packagedAs`; none when every check passed as in such a package. */
  problems(packagedAs: string): string[] {
    if (!this.#results) return ["the installed app gave no whole self-test report"];
    return [
      ...this.#results.filter(({ ok }) => !ok).map(({ name, detail }) => `${name}: ${detail ?? "failed"}`),
      ...(this.#results.some(({ name, detail }) => name === SelftestReport.#packageCheck && detail === packagedAs)
        ? []
        : [`"${SelftestReport.#packageCheck}" did not run as in a .${packagedAs}`]),
    ];
  }
}
