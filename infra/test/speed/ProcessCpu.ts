import { readdir, readFile } from "node:fs/promises";

/** CPU time used so far, in milliseconds. */
export interface CpuReading {
  /** The process that holds the port: the gateway, or all of a direct server but its page worker. */
  front: number;
  /** Every process it started: the replicas and their page workers. */
  behind: number;
}

export interface ProcessRow {
  pid: number;
  parent: number;
  cpuMs: number;
}

export class ProcessCpu {
  //? The kernel tells the time in ticks of 10 ms on every architecture Linux runs on here.
  static readonly #tickMs = 10;

  static async of(pid: number): Promise<CpuReading> {
    return ProcessCpu.sum(
      pid,
      process.platform === "linux" ? await ProcessCpu.#fromProc() : await ProcessCpu.#fromPs(),
    );
  }

  static sum(pid: number, rows: ProcessRow[]): CpuReading {
    const below = new Set([pid]);
    for (let before = 0; before !== below.size;) {
      before = below.size;
      for (const row of rows) if (below.has(row.parent)) below.add(row.pid);
    }
    below.delete(pid);
    const front = rows.find((row) => row.pid === pid)?.cpuMs ?? 0;
    return { front, behind: rows.reduce((total, row) => total + (below.has(row.pid) ? row.cpuMs : 0), 0) };
  }

  //? The name stands in parentheses and may hold spaces and parentheses itself, so the fields count from the last one.
  static readStat(stat: string): ProcessRow {
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const [parent, user, system] = [fields[1], fields[11], fields[12]].map(Number);
    return {
      pid: Number.parseInt(stat, 10),
      parent: parent ?? 0,
      cpuMs: ((user ?? 0) + (system ?? 0)) * ProcessCpu.#tickMs,
    };
  }

  //? macOS tells the time as minutes, however many, and seconds.
  static readPs(line: string): ProcessRow {
    const [pid, parent, time = ""] = line.trim().split(/\s+/);
    const [minutes = 0, seconds = 0] = time.split(":").map(Number);
    return { pid: Number(pid), parent: Number(parent), cpuMs: (minutes * 60 + seconds) * 1000 };
  }

  static async #fromProc() {
    const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
    const stats = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/stat`, "utf8").catch(() => null)));
    return stats.filter((stat) => stat !== null).map(ProcessCpu.readStat);
  }

  static async #fromPs() {
    const listed = await new Response(Bun.spawn(["ps", "-axo", "pid=,ppid=,time="]).stdout).text();
    return listed.split("\n").filter(Boolean).map(ProcessCpu.readPs);
  }
}
