// akan-native test <platform|all>: builds a dev build, launches it with PUBLIC_SELFTEST=1 and waits for the
// app's self-test report line `AKAN_NATIVE_SELFTEST {json}` in the host log (NF-3). The same page-side
// test runs on every host; see examples/sample/src/selftest.ts for the contract.

import { DESKTOP_OSES, PLATFORMS } from "../../../core/src/boot.ts";
import { checkFlags, parseArgs, stringFlag } from "../lib/args.ts";
import { onStopSignal } from "../lib/launch.ts";
import { bold, CliError, dim, green, log, red } from "../lib/log.ts";
import { selftestLog, type SelftestReport } from "../lib/selftest-report.ts";
import { hostTargets, type TargetPlatform } from "../platforms/index.ts";
import { BOOLEAN_FLAGS, buildOptionsFromArgs, runFromArgs } from "./build.ts";

export const TEST_USAGE = `akan-native test <${PLATFORMS.join("|")}|all> [--app <dir>] [--mode <mode>] [--skip-web-build] [--timeout <s>] [--device <name>] [--avd <name>] [--sandbox]`;

const printResults = ({ results }: SelftestReport) => {
  for (const { ok, name, detail } of results)
    log.info(`${ok ? green("PASS") : red("FAIL")} ${name}${detail ? dim(` — ${detail}`) : ""}`);
};

const passedOf = ({ results }: SelftestReport) => `${results.filter(({ ok }) => ok).length}/${results.length}`;

export async function test(argv: string[]): Promise<number> {
  const args = parseArgs(argv, BOOLEAN_FLAGS);
  // Always a debug build: the self-test needs the runtime env override (PUBLIC_SELFTEST).
  checkFlags(args, ["app", "mode", "skip-web-build", "timeout", "device", "avd", "sandbox"], TEST_USAGE);
  const which = args.positional[0] ?? "all";
  // all: what this machine can build (desktop apps and iOS only on their own OS).
  const platforms: TargetPlatform[] = which === "all" ? hostTargets() : [which as TargetPlatform];
  if (platforms.some((p) => !PLATFORMS.includes(p)))
    throw new CliError(`expected a platform or "all": ${PLATFORMS.join(", ")}`, 2);
  const timeout = Number(stringFlag(args, "timeout") ?? 180) * 1000;

  const summary: { platform: string; ok: boolean; detail: string }[] = [];
  for (const [i, platform] of platforms.entries()) {
    // The SPA is built once; later platforms reuse web.dir.
    if (i > 0) args.flags["skip-web-build"] = true;
    const options = await buildOptionsFromArgs(args, { mode: "development", profile: "debug" }, platform);
    const tail: string[] = [];
    const told = selftestLog(platform);
    let resolveReport!: () => void;
    const reported = new Promise<void>((resolve) => (resolveReport = resolve));
    // --device: a simulator, a connected device's serial or a paired iPhone; --avd: an AVD to start (Android).
    const { running: app } = await runFromArgs(args, options, {
      // Desktop dev builds: dialogs, file panels and JS alerts end by themselves after 300 ms,
      // alerts with the first button and file panels with Cancel (native/desktop/src/panels.rs);
      // AKAN_NATIVE_TEST_PANELS in the environment overrides the answers. On macOS the page keeps running
      // when the test window opens behind other apps (AKAN_NATIVE_TEST_NO_THROTTLING, lib.rs).
      runtimeEnv: {
        AKAN_NATIVE_PUBLIC_SELFTEST: "1",
        ...((DESKTOP_OSES as readonly TargetPlatform[]).includes(platform)
          ? {
              AKAN_NATIVE_TEST_PANELS: process.env.AKAN_NATIVE_TEST_PANELS ?? "auto",
              AKAN_NATIVE_TEST_NO_THROTTLING: "1",
            }
          : {}),
      },
      headless: true,
      onBuilt: () => log.step(`self-test on ${platform}`),
      onLine(line) {
        if (told.read(line)) {
          if (told.report()) resolveReport();
          return;
        }
        tail.push(line);
        if (tail.length > 40) tail.shift();
      },
    });
    const off = onStopSignal(() => {
      void app.stop();
      process.exit(130);
    });
    const timer = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), timeout));
    const outcome = await Promise.race([
      reported.then(() => "report" as const),
      app.exited.then(() => "exited" as const),
      timer,
    ]);
    off();
    void app.stop();

    const report = told.report();
    if (report) {
      printResults(report);
      summary.push({ platform, ok: report.pass, detail: passedOf(report) });
      continue;
    }
    const ended = outcome === "exited" ? "exited" : "timeout";
    const known = told.unfinished(ended);
    printResults(known);
    log.error(`${platform}: no self-test report (${ended})`);
    if (tail.some((line) => line.includes("single-instance: another instance is already running"))) {
      log.info(
        `  The app is already running (single-instance handed this launch over). Quit it and run the test again.`,
      );
    }
    for (const line of tail.slice(-20)) log.info(dim(line));
    const reached = known.results.length > 0 ? `, ${passedOf(known)} of the checks it came to` : "";
    summary.push({ platform, ok: false, detail: `no report (${ended})${reached}` });
  }

  console.info("");
  for (const s of summary) console.info(`${s.ok ? green("✓") : red("✗")} ${bold(s.platform.padEnd(8))} ${s.detail}`);
  return summary.every((s) => s.ok) ? 0 : 1;
}
