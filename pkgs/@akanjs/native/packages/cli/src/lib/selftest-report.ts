export interface SelftestResult {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SelftestReport {
  pass: boolean;
  platform: string;
  results: SelftestResult[];
}

const MARKER = "AKAN_NATIVE_SELFTEST ";
/** The report in base64 parts (`AKAN_NATIVE_SELFTEST_PART 1/3 …`): host logs cut long lines (Android ~4 KB). */
const PART = /AKAN_NATIVE_SELFTEST_PART (\d+)\/(\d+) ([A-Za-z0-9+/=]+)/;
const BEGAN = /\bselftest: (.+)$/;
/** One check's result, told as it ends: what is known of an app that never gives its report. */
const ENDED = /AKAN_NATIVE_SELFTEST_CHECK (\{.*\})/;

function parsed<T>(json: string): T | null {
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

/** Reads an app's self-test out of its log. */
export function selftestLog(platform: string) {
  const parts = new Map<number, string>();
  const ended = new Map<string, SelftestResult>();
  let running: string | undefined;
  let whole: SelftestReport | null = null;

  return {
    /** Whether the line was a piece of the report. */
    read(line: string): boolean {
      const [, index, count, chunk] = PART.exec(line) ?? [];
      if (chunk) {
        parts.set(Number(index), chunk);
        if (parts.size < Number(count)) return true;
        const encoded = [...parts].sort(([a], [b]) => a - b).map(([, text]) => text);
        whole = parsed(Buffer.from(encoded.join(""), "base64").toString("utf8"));
        return whole !== null;
      }
      const at = line.indexOf(MARKER);
      if (at >= 0) {
        whole = parsed(line.slice(at + MARKER.length));
        return whole !== null;
      }
      const result = parsed<SelftestResult>(ENDED.exec(line)?.[1] ?? "");
      if (result) {
        ended.set(result.name, result);
        if (running === result.name) running = undefined;
        return true;
      }
      running = BEGAN.exec(line)?.[1] ?? running;
      return false;
    },
    report: () => whole,
    /** The checks that ended, and the one that did not, of an app that gave no report. */
    unfinished(outcome: "timeout" | "exited"): SelftestReport {
      const why = outcome === "timeout" ? "had not ended when the time was up" : "the app ended in the middle of it";
      const results = [...ended.values()].filter(({ name }) => name !== running);
      if (running) results.push({ name: running, ok: false, detail: why });
      return { pass: false, platform, results };
    },
  };
}
