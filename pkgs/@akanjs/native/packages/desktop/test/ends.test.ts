import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEnds, type EndsOptions, readCrashReport } from "../src/ends.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-ends-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const app = { id: "com.example.shop", version: "1.4.0", build: 57 };
//? No process has a PID past the systems' limits (99999, 4194304).
const GONE = 99_999_999;

let count = 0;
function machine(platform: NodeJS.Platform) {
  const home = join(root, String(++count));
  const reports = join(home, "reports");
  mkdirSync(reports, { recursive: true });
  const start = (options: Partial<EndsOptions> = {}) =>
    createEnds({ dir: join(home, "ends"), app, platform, reports, reportWaitMs: 0, boot: 1_000, ...options });
  const files = () => readdirSync(join(home, "ends")).sort();
  //? Linux gives a file the time of its last clock tick, up to 4 ms back: a report would be older than the run it is of.
  const writeReport = (name: string, text: string, at = Date.now() + 1_000) => {
    writeFileSync(join(reports, name), text);
    utimesSync(join(reports, name), at / 1_000, at / 1_000);
  };
  return { start, files, writeReport, dir: join(home, "ends") };
}
const told = async (ends: { read(): ReturnType<ReturnType<typeof createEnds>["read"]> }) =>
  (await ends.read()).map(({ kind, name, stack, version, count }) => [kind, name, stack, version, count]);

const report = (pid: number, over: object = {}, head: object = {}) =>
  `${JSON.stringify({ app_name: "Shop", bug_type: "309", bundleID: app.id, os_version: "macOS 26.5", ...head })}\n${JSON.stringify(
    {
      pid,
      exception: { type: "EXC_BAD_ACCESS", signal: "SIGSEGV", subtype: "KERN_INVALID_ADDRESS at 0x0" },
      termination: { namespace: "SIGNAL", code: 11, indicator: "Segmentation fault: 11" },
      faultingThread: 1,
      threads: [
        { frames: [{ imageIndex: 0, imageOffset: 1 }] },
        {
          triggered: true,
          frames: [
            { imageIndex: 0, imageOffset: 165_304 },
            { imageIndex: 1, imageOffset: 16, symbol: "objc_msgSend", symbolLocation: 16 },
          ],
        },
      ],
      usedImages: [
        { name: "libakan_native_desktop.dylib", uuid: "70b89f27-1634-3580-a695-57cdb41d7743", base: 4_300_000_000 },
        { name: "libobjc.A.dylib", uuid: "11a62f2e-8212-30f3-84c1-e8497440acf8", base: 6_000_000_000 },
      ],
      userID: 501,
      crashReporterKey: "F0E1",
      ...over,
    },
  )}`;
const crashed =
  "(Namespace SIGNAL, Code 11)\nat libakan_native_desktop.dylib + 0x285b8 (70b89f27-1634-3580-a695-57cdb41d7743)\nat objc_msgSend libobjc.A.dylib + 0x10 (11a62f2e-8212-30f3-84c1-e8497440acf8)";

describe("ends of a desktop app's runs", () => {
  test("a run that quit is not told of, one that ended without quitting is, once", async () => {
    const { start, files } = machine("win32");
    start({ pid: GONE }).quit();
    const after = start();
    expect(await told(after)).toEqual([]);
    after.quit();
    expect(files()).toEqual([]);

    start({ pid: GONE });
    const next = start({ app: { ...app, version: "1.5.0" } });
    const ends = await next.read();
    expect(ends.map(({ kind, name, version, build }) => [kind, name, version, build])).toEqual([
      ["unclean", "EndedWithoutQuitting", "1.4.0", "57"],
    ]);
    //? A second window's page asks too.
    expect(await next.read()).toEqual([]);
    next.sent(ends.map(({ at }) => at));
    next.quit();
    expect(await told(start())).toEqual([]);
  });

  test("an app that keeps ending before a page could send it says so once, with how often", async () => {
    const { start } = machine("linux");
    for (let i = 0; i < 4; i++) await start({ pid: GONE }).read();
    expect(await told(start())).toEqual([["unclean", "EndedWithoutQuitting", "", "1.4.0", 4]]);
  });

  test("a run still going, and one the system ended by starting anew, are not told of", async () => {
    const { start, files } = machine("linux");
    start({ pid: GONE, boot: 5_000 });
    start({ pid: process.ppid });
    expect(await told(start())).toEqual([]);
    expect(files()).toEqual([`run-${process.pid}.json`, `run-${process.ppid}.json`].sort());
  });

  test("a panic of the shell is told of by its place", async () => {
    const { start, dir } = machine("linux");
    start({ pid: process.pid + 1 }).quit();
    writeFileSync(join(dir, "run-7.json"), "{");
    start({ pid: GONE });
    writeFileSync(join(dir, `run-${GONE}.panic`), "tao-0.37.1/src/window.rs:12:5");
    expect(await told(start())).toEqual([["crash", "Panic", "at tao-0.37.1/src/window.rs:12:5", "1.4.0", 1]]);
    expect(readdirSync(dir).sort()).toEqual(["ends.json", `run-${process.pid}.json`]);
  });

  test("macOS: the system's crash report says why, also one written after the app was started again", async () => {
    const { start, writeReport } = machine("darwin");
    start({ pid: GONE });
    writeReport("Other-2026.ips", report(GONE, {}, { bundleID: "com.example.other" }));
    writeReport("Broken-2026.ips", "{");
    const next = start({ reportWaitMs: 10_000 });
    setTimeout(() => writeReport("Shop-2026.ips", report(GONE)), 100);
    expect(await told(next)).toEqual([["crash", "EXC_BAD_ACCESS (SIGSEGV)", crashed, "1.4.0", 1]]);
  });

  test("macOS: an app somebody forced to quit left no report and is not told of", async () => {
    const { start, files } = machine("darwin");
    start({ pid: GONE });
    expect(await told(start())).toEqual([]);
    expect(files()).toEqual([`run-${process.pid}.json`]);
  });

  test("macOS: a report on a volume of whole seconds is this run's, one of an hour ago is not", async () => {
    for (const [age, names] of [
      [900, ["EXC_BAD_ACCESS (SIGSEGV)"]],
      [3_600_000, []],
    ] as const) {
      const { start, writeReport } = machine("darwin");
      start({ pid: GONE });
      writeReport("Shop-2026.ips", report(GONE), Date.now() - age);
      expect((await told(start())).map(([, name]) => name)).toEqual([...names]);
    }
  });

  test("macOS: the same crash is one end, wherever Bun put the code it made for it", async () => {
    const { start, writeReport } = machine("darwin");
    const atRunTime = (pid: number, imageOffset: number) =>
      report(pid, {
        faultingThread: 0,
        threads: [
          {
            frames: [
              { imageIndex: 0, imageOffset: 16 },
              { imageIndex: 1, imageOffset },
            ],
          },
        ],
        usedImages: [
          { name: "libakan_native_desktop.dylib", uuid: "70b89f27", base: 4_300_000_000 },
          { uuid: "00000000-0000-0000-0000-000000000000", base: 0 },
        ],
      });
    for (const [i, address] of [4_569_293_180, 4_569_915_772].entries()) {
      start({ pid: GONE + i });
      writeReport(`Shop-${i}.ips`, atRunTime(GONE + i, address));
    }
    expect(await told(start())).toEqual([
      [
        "crash",
        "EXC_BAD_ACCESS (SIGSEGV)",
        "(Namespace SIGNAL, Code 11)\nat libakan_native_desktop.dylib + 0x10 (70b89f27)\nat ?",
        "1.4.0",
        2,
      ],
    ]);
  });

  test("a damaged record holds up no other", async () => {
    const kept = {
      kind: "page",
      name: "PageProcessEnded",
      stack: "(oom)",
      version: "1.3.0",
      build: "56",
      bundle: null,
    };
    for (const damaged of [null, 7, { ...kept, stack: null, at: 1, count: 1, sentAt: null }, { ...kept, at: "x" }]) {
      const { start, dir } = machine("linux");
      start({ pid: GONE });
      const whole = { ...kept, at: Date.now(), count: 1, sentAt: null };
      writeFileSync(join(dir, "ends.json"), JSON.stringify([damaged, whole]));
      writeFileSync(join(dir, "run-7.json"), JSON.stringify(damaged));
      expect((await told(start())).map(([, name]) => name)).toEqual(["PageProcessEnded", "EndedWithoutQuitting"]);
      expect(readdirSync(dir).sort()).toEqual(["ends.json", `run-${process.pid}.json`]);
    }
  });

  test("a panic of a run that had quit says nothing of a later run with its number", async () => {
    const { start, dir, files } = machine("linux");
    start({ pid: GONE }).quit();
    writeFileSync(join(dir, `run-${GONE}.panic`), "tao-0.37.1/src/window.rs:12:5");
    start().quit();
    expect(files()).toEqual([]);
  });

  test("Windows: the browser process all windows had is one end, and so is the run that ends with it", async () => {
    const { start } = machine("win32");
    const ends = start({ pid: GONE });
    for (let window = 1; window <= 3; window++) ends.pageEnded("browserExited");
    expect(await told(start())).toEqual([["page", "PageProcessEnded", "(browserExited)", "1.4.0", 1]]);
  });

  test("a page process that ended is told of in the same run", async () => {
    const { start } = machine("darwin");
    const ends = start();
    ends.pageEnded("oom");
    ends.pageEnded("unresponsive");
    expect(await told(ends)).toEqual([
      ["page", "PageProcessEnded", "(oom)", "1.4.0", 1],
      ["page", "PageNotResponding", "(unresponsive)", "1.4.0", 1],
    ]);
  });
});

test("a crash report of another process, a hang and a report of a run that went on are not this end", () => {
  expect(readCrashReport(report(7), app.id, 7)).toEqual({ name: "EXC_BAD_ACCESS (SIGSEGV)", stack: crashed });
  expect(readCrashReport(report(7), app.id, 8)).toBeNull();
  expect(readCrashReport(report(7, {}, { bug_type: "298" }), app.id, 7)).toBeNull();
  expect(readCrashReport(report(7, { isNonFatal: 1 }), app.id, 7)).toBeNull();
});
