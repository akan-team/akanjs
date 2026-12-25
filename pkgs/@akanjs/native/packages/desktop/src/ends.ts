// Runs of a desktop app that ended badly, kept until a page has sent them ($host.ends, packages/core/src/ends.ts).
//
// <app local data>/akan-native-ends/: ends.json (KeptEnd[]), and per run run-<pid>.json, which quitting removes. One whose
// process is gone ended without quitting, and the next start says what it can of it:
//   a panic of the shell   run-<pid>.panic, which the shell writes as it aborts (native/desktop/src/panic_file.rs)
//   macOS                  the crash report the system wrote for that process. Without one the app was killed, by a person
//                          or by a shutdown, which is no crash.
//   Windows, Linux         nothing says why. Told of as "unclean", unless the system started anew since, as after a
//                          power cut or a shutdown that did not wait.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, uptime } from "node:os";
import { join } from "node:path";
import type { AppInfo } from "../../core/src/boot.ts";
import { endsSent, endsToSend, type KeptEnd, noteEnd, type RunEnd } from "../../core/src/endRules.ts";
import { errorCode } from "../../core/src/errors.ts";
import { appLocalDataDir } from "./paths.ts";

interface Run {
  pid: number;
  /** When the system started, in seconds: a PID of another boot names another process now. */
  boot: number;
  startedAt: number;
  version: string;
  build: string;
}

export interface EndsOptions {
  dir: string;
  app: Pick<AppInfo, "id" | "version" | "build">;
  platform?: NodeJS.Platform;
  /** Where macOS keeps the crash reports of this user's processes. */
  reports?: string;
  /** macOS writes a report 1 to 15 s after the crash, and the app may be started again before it is there. */
  reportWaitMs?: number;
  pid?: number;
  boot?: number;
}

export interface DesktopEnds {
  /** The app quits in order: this run needs no telling. */
  quit(): void;
  /** A window's web content process ended. */
  pageEnded(reason: string): void;
  read(): Promise<KeptEnd[]>;
  sent(at: number[]): void;
}

export const endsDir = (appId: string) => join(appLocalDataDir(appId), "akan-native-ends");
export const panicFile = (appId: string, pid = process.pid) => join(endsDir(appId), `run-${pid}.panic`);

const BOOT_SLACK_S = 60;
const FRAMES = 30;
const REPORT_LIMIT = 32 * 1024 * 1024;
//? A home folder on an HFS+ volume keeps whole seconds: a report there looks up to a second older than it is.
const REPORT_SLACK_MS = 1_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

const quietly = <T>(run: () => T): T | undefined => {
  try {
    return run();
  } catch (error) {
    console.warn(`[akan-native] ends of runs: ${String(error)}`);
    return undefined;
  }
};

interface CrashReport {
  pid?: number;
  isNonFatal?: unknown;
  isSimulated?: unknown;
  exception?: { type?: string; signal?: string };
  termination?: { namespace?: string; code?: number };
  faultingThread?: number;
  threads?: { frames?: { imageIndex?: number; imageOffset?: number; symbol?: string }[] }[];
  usedImages?: { name?: string; uuid?: string }[];
}

/**
 * What of a macOS crash report is kept, null for a report of another process: the exception and the crashed thread's
 * frames as image, offset and image id. The format is
 * developer.apple.com/documentation/xcode/interpreting-the-json-format-of-a-crash-report.
 */
export function readCrashReport(text: string, app: string, pid: number): Pick<RunEnd, "name" | "stack"> | null {
  const line = text.indexOf("\n");
  const head = JSON.parse(text.slice(0, line)) as { bug_type?: string; bundleID?: string };
  if (head.bug_type !== "309" || head.bundleID !== app) return null;
  const report = JSON.parse(text.slice(line + 1)) as CrashReport;
  if (report.pid !== pid || report.isNonFatal || report.isSimulated) return null;
  const { type = "Crash", signal } = report.exception ?? {};
  const { namespace, code } = report.termination ?? {};
  const frames = (report.threads?.[report.faultingThread ?? 0]?.frames ?? []).slice(0, FRAMES).map((frame) => {
    const image = report.usedImages?.[frame.imageIndex ?? -1];
    const symbol = frame.symbol ? `${frame.symbol} ` : "";
    //? Code made at run time is in no image and at another address in every run.
    if (!image?.name) return `at ${symbol}?`;
    return `at ${symbol}${image.name} + 0x${(frame.imageOffset ?? 0).toString(16)} (${image.uuid ?? "?"})`;
  });
  return {
    name: signal ? `${type} (${signal})` : type,
    stack: [...(namespace ? [`(Namespace ${namespace}, Code ${code ?? 0})`] : []), ...frames].join("\n"),
  };
}

const KINDS: Record<RunEnd["kind"], true> = {
  crash: true,
  hang: true,
  memory: true,
  start: true,
  page: true,
  unclean: true,
};

function isKeptEnd(end: unknown): end is KeptEnd {
  const { kind, name, stack, version, build, bundle, at, count, sentAt } = (end ?? {}) as Record<string, unknown>;
  return (
    Object.hasOwn(KINDS, String(kind)) &&
    [name, stack, version, build, bundle ?? ""].every((text) => typeof text === "string") &&
    [at, count, sentAt ?? 0].every((number) => typeof number === "number")
  );
}

export function createEnds(options: EndsOptions): DesktopEnds {
  const { dir, app, platform = process.platform, reportWaitMs = 30_000, pid = process.pid } = options;
  const reports = options.reports ?? join(homedir(), "Library", "Logs", "DiagnosticReports");
  const boot = options.boot ?? Math.round(Date.now() / 1000 - uptime());
  const now: Run = { pid, boot, startedAt: Date.now(), version: app.version, build: String(app.build ?? "") };
  const file = join(dir, "ends.json");
  const marker = (run: number) => join(dir, `run-${run}.json`);
  const panic = (run: number) => join(dir, `run-${run}.panic`);

  const load = (): KeptEnd[] => {
    try {
      const ends = JSON.parse(readFileSync(file, "utf8")) as unknown;
      return Array.isArray(ends) ? ends.filter(isKeptEnd) : [];
    } catch {
      return [];
    }
  };
  /** Every window's page asks, and one of them is told. */
  const told = new Set<number>();
  const save = (ends: KeptEnd[]) => {
    writeFileSync(`${file}.new`, JSON.stringify(ends));
    renameSync(`${file}.new`, file);
  };
  const note = (kind: RunEnd["kind"], told: Pick<RunEnd, "name" | "stack">, run: Run, at: number) => {
    const { version, build } = run;
    save(noteEnd(load(), { kind, ...told, version, build, bundle: null, at }));
  };

  /** null for one the process ended while writing: it says nothing, and goes. */
  const runOf = (path: string): Run | null => {
    try {
      const run = JSON.parse(readFileSync(path, "utf8")) as Run | null;
      if (typeof run?.pid === "number") return run;
    } catch {
      // Not even JSON.
    }
    rmSync(path, { force: true });
    return null;
  };

  const reportOf = (run: Run) => {
    for (const name of existsSync(reports) ? readdirSync(reports) : []) {
      if (!name.endsWith(".ips")) continue;
      try {
        const { mtimeMs, size } = statSync(join(reports, name));
        if (mtimeMs < run.startedAt - REPORT_SLACK_MS || size > REPORT_LIMIT) continue;
        const told = readCrashReport(readFileSync(join(reports, name), "utf8"), app.id, run.pid);
        if (told) return { told, at: Math.round(mtimeMs) };
      } catch {
        // One being written, or in a format of its own: another look or another report may do.
      }
    }
    return null;
  };

  const explain = async (run: Run, sameBoot: boolean) => {
    const place = quietly(() => (existsSync(panic(run.pid)) ? readFileSync(panic(run.pid), "utf8") : ""));
    if (place)
      note("crash", { name: "Panic", stack: `at ${place}` }, run, Math.round(statSync(panic(run.pid)).mtimeMs));
    else if (platform === "darwin") {
      const until = Date.now() + (sameBoot ? reportWaitMs : 0);
      let found = reportOf(run);
      while (!found && Date.now() < until) {
        await Bun.sleep(Math.min(1_000, reportWaitMs));
        found = reportOf(run);
      }
      if (found) note("crash", found.told, run, found.at);
    } else if (sameBoot) note("unclean", { name: "EndedWithoutQuitting", stack: "" }, run, now.startedAt);
    rmSync(panic(run.pid), { force: true });
    if (run.pid !== pid) rmSync(marker(run.pid), { force: true });
  };

  const gone = quietly(() => {
    mkdirSync(dir, { recursive: true });
    const files = readdirSync(dir);
    //? The shell can still panic after its run had quit. A later run with that number is another one.
    for (const name of files)
      if (name.endsWith(".panic") && !files.includes(name.replace(/panic$/, "json")))
        rmSync(join(dir, name), { force: true });
    const runs = files
      .filter((name) => /^run-\d+\.json$/.test(name))
      .flatMap((name) => runOf(join(dir, name)) ?? [])
      .map((run) => ({ run, sameBoot: Math.abs(run.boot - boot) < BOOT_SLACK_S }))
      .filter(({ run, sameBoot }) => run.pid === pid || !sameBoot || !alive(run.pid));
    writeFileSync(marker(pid), JSON.stringify(now));
    return runs;
  });
  const explained = Promise.all(
    (gone ?? []).map(({ run, sameBoot }) =>
      explain(run, sameBoot).catch((error: unknown) => console.warn(`[akan-native] ends of runs: ${String(error)}`)),
    ),
  );

  return {
    quit: () => void quietly(() => rmSync(marker(pid), { force: true })),
    pageEnded: (reason) =>
      void quietly(() => {
        //? Windows: every window's page had the one browser process, and the app ends with it.
        if (reason === "browserExited") {
          if (!existsSync(marker(pid))) return;
          rmSync(marker(pid));
        }
        const name = reason === "unresponsive" ? "PageNotResponding" : "PageProcessEnded";
        note("page", { name, stack: `(${reason})` }, now, Date.now());
      }),
    async read() {
      await explained;
      const ends = endsToSend(load(), Date.now()).filter(({ at }) => !told.has(at));
      for (const { at } of ends) told.add(at);
      return ends;
    },
    sent: (at) => void quietly(() => save(endsSent(load(), at, Date.now()))),
  };
}
