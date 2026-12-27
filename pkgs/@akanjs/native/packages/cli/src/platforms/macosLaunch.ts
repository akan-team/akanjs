import { closeSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Launched, type LaunchOptions, pipeLines, printLine } from "../lib/launch.ts";

const FINDER_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const FINDER_KEEPS = ["HOME", "USER", "LOGNAME", "TMPDIR", "SHELL"];

//? `open` hands the app its own environment, so a Finder launch's PATH must be set here.
export function finderEnv(
  extra: Record<string, string>,
  from: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = { PATH: FINDER_PATH };
  for (const [key, value] of Object.entries(from)) {
    if (value !== undefined && (FINDER_KEEPS.includes(key) || key.startsWith("AKAN_NATIVE_"))) env[key] = value;
  }
  return { ...env, ...extra };
}

//? `ps` prints the executable's real path, symlinks such as /tmp → /private/tmp resolved.
export function pidsOf(psOutput: string, exe: string): number[] {
  const pids: number[] = [];
  for (const line of psOutput.split("\n")) {
    const match = /^\s*(\d+)\s(.*)$/.exec(line);
    if (match && (match[2] === exe || match[2]?.startsWith(`${exe} `))) pids.push(Number(match[1]));
  }
  return pids;
}

const kill = (pid: number) => {
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
};

//? A slim Linux has no `ps`; there an app that starts itself again is not found.
const runningPids = (exe: string): number[] => {
  const ps = Bun.which("ps");
  return ps ? pidsOf(Bun.spawnSync([ps, "-axo", "pid=,args="], { stdout: "pipe" }).stdout.toString(), exe) : [];
};

/** The processes of an app's executable that run since this was called, the one that `app.relaunch()` starts among them. */
export function processesOf(exe: string): { pids: () => number[]; quit: () => void } {
  const real = realpathSync(exe);
  const before = new Set(runningPids(real));
  const pids = () => runningPids(real).filter((pid) => !before.has(pid));
  return {
    pids,
    quit: () => {
      for (const pid of pids()) kill(pid);
    },
  };
}

export function tailLines(path: string, onLine: (line: string) => void, intervalMs = 100): { stop(): void } {
  const fd = openSync(path, "r");
  const decoder = new TextDecoder();
  const chunk = new Uint8Array(64 * 1024);
  let pending = "";
  const read = () => {
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      pending += decoder.decode(chunk.subarray(0, n), { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) onLine(line.replace(/\r$/, ""));
    }
  };
  const timer = setInterval(read, intervalMs);
  return {
    stop() {
      clearInterval(timer);
      read();
      if (pending) onLine(pending);
      pending = "";
      closeSync(fd);
    },
  };
}

/** Resolves once none of the app is left, `app.relaunch()` and an update counted: they start it within a second. */
export async function untilGone(running: () => number, pauseMs = 1500): Promise<void> {
  do await Bun.sleep(pauseMs);
  while (running() > 0);
}

//? macOS asks for the camera, microphone and notifications as the responsible process: the terminal for a child of the
//? CLI, the app itself when LaunchServices opens it. `open -W` exits 0 whatever the app's code, so the self-test, which
//? needs it, runs headless through the executable.
export function launchThroughLaunchServices(appPath: string, exe: string, opts: LaunchOptions): Launched {
  const onLine = opts.onLine ?? printLine;
  const dir = mkdtempSync(join(tmpdir(), "akan-native-open-"));
  const [stdout, stderr] = [join(dir, "stdout.log"), join(dir, "stderr.log")];
  writeFileSync(stdout, "");
  writeFileSync(stderr, "");
  const tails = [tailLines(stdout, onLine), tailLines(stderr, onLine)];
  const app = processesOf(exe);
  const proc = Bun.spawn(["/usr/bin/open", "-n", "-W", "--stdout", stdout, "--stderr", stderr, appPath], {
    env: finderEnv(opts.env),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const own = Promise.all([pipeLines(proc.stdout, onLine), pipeLines(proc.stderr, onLine)]);
  let pid: number | undefined;
  let stopping = false;
  const finding = setInterval(() => {
    [pid] = app.pids();
    if (pid === undefined) return;
    clearInterval(finding);
    if (stopping) kill(pid);
  }, 100);
  return {
    exited: proc.exited.then(async (code) => {
      clearInterval(finding);
      await own;
      if (code === 0 && !stopping) await untilGone(() => (stopping ? 0 : app.pids().length));
      for (const tail of tails) tail.stop();
      rmSync(dir, { recursive: true, force: true });
      return code;
    }),
    stop: () => {
      stopping = true;
      if (pid !== undefined) app.quit();
    },
  };
}
