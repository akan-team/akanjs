import { dlopen, FFIType } from "bun:ffi";

const PS_RSS_TIMEOUT_MS = 2_000;

// `rusage_info_v0` of <sys/resource.h>: a 16-byte uuid, then ten u64 fields, `ri_phys_footprint` the eighth.
const RUSAGE_INFO_V0 = 0;
const RUSAGE_INFO_V0_WORDS = 12;
const PHYS_FOOTPRINT_WORD = 9;

const openLibproc = () =>
  dlopen("/usr/lib/libproc.dylib", {
    proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  }).symbols;

export class ProcessRss {
  static #libproc: ReturnType<typeof openLibproc> | null = null;

  static async bytesOf(pid: number): Promise<number | null> {
    if (process.platform === "win32")
      return await ProcessRss.#readRssKbVia(
        ["tasklist", "/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
        ProcessRss.#tasklistRssKb,
      );
    if (process.platform === "darwin") return ProcessRss.#footprintBytes(pid);
    const status = await Bun.file(`/proc/${pid}/status`)
      .text()
      .catch(() => null);
    const vmRssKb = status === null ? null : /VmRSS:\s+(\d+) kB/.exec(status)?.[1];
    if (vmRssKb) return Number(vmRssKb) * 1024;
    return await ProcessRss.#readRssKbVia(["ps", "-o", "rss=", "-p", String(pid)], (output) => Number(output.trim()));
  }

  // Bounded: a `ps` that hangs under load would silently cancel the recycle awaiting it.
  static async #readRssKbVia(
    command: string[],
    parseKb: (output: string) => number,
    timeoutMs = PS_RSS_TIMEOUT_MS,
  ): Promise<number | null> {
    let proc: Bun.Subprocess<"ignore", "pipe", "ignore">;
    try {
      proc = Bun.spawn(command, { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return null;
    }
    const killer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
    try {
      const output = await new Response(proc.stdout).text();
      await proc.exited;
      const rssKb = parseKb(output);
      return Number.isFinite(rssKb) && rssKb > 0 ? rssKb * 1024 : null;
    } catch {
      return null;
    } finally {
      clearTimeout(killer);
    }
  }

  // `Mem Usage` is the working set (what `process.memoryUsage.rss()` reports on Windows) in locale-grouped KB.
  static #tasklistRssKb(output: string): number {
    const memUsage = /"([^"]*)"\s*$/m.exec(output)?.[1];
    return memUsage ? Number(memUsage.replace(/\D/g, "")) : Number.NaN;
  }

  // The footprint is what `process.memoryUsage.rss()` reports on macOS; `ps` counts freed pages and misses compressed ones.
  // Not the `footprint` command: with developer mode off, macOS holds it behind a password dialog.
  static #footprintBytes(pid: number): number | null {
    try {
      ProcessRss.#libproc ??= openLibproc();
      const usage = new BigUint64Array(RUSAGE_INFO_V0_WORDS);
      if (ProcessRss.#libproc.proc_pid_rusage(pid, RUSAGE_INFO_V0, usage) !== 0) return null;
      return Number(usage[PHYS_FOOTPRINT_WORD]) || null;
    } catch {
      return null;
    }
  }
}
