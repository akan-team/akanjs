import path from "node:path";
import type { PlatformGatePolicy } from "../cloud/constants";
import { BunTestReport } from "./BunTestReport";
import type { IdleWatchedResult } from "./IdleWatchedProcess";
import type { TestSnapshot } from "./TestSnapshot";

export type RemoteTestPlatform = "linux" | "windows";
export type PackageTestStatus = "pass" | "fail" | "hung";

export interface PackageTestResult {
  pkg: string;
  status: PackageTestStatus;
  report: BunTestReport;
  ms: number;
  logPath: string;
}

export interface PlatformTestResult {
  platform: RemoteTestPlatform;
  policy: PlatformGatePolicy;
  packages: PackageTestResult[];
  envWarnings: string[];
  infraError: string | null;
  ms: number;
}

export interface PlatformRunContext {
  snapshot: TestSnapshot;
  envPath: string;
  runId: string;
  logDir: string;
  pkgs: string[];
  onProgress: (message: string) => void;
}

export abstract class PlatformTestTarget {
  static readonly installIdleMs = 5 * 60_000;
  static readonly testIdleMs = 2 * 60_000;
  protected static readonly remoteEnv = {
    GIT_AUTHOR_NAME: "akan-test",
    GIT_AUTHOR_EMAIL: "akan-test@localhost",
    GIT_COMMITTER_NAME: "akan-test",
    GIT_COMMITTER_EMAIL: "akan-test@localhost",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "init.defaultBranch",
    GIT_CONFIG_VALUE_0: "main",
  };

  abstract readonly platform: RemoteTestPlatform;
  abstract readonly policy: PlatformGatePolicy;
  protected readonly tolerateScriptFailures: string[] = [];

  protected abstract prepare(context: PlatformRunContext): Promise<void>;
  protected abstract exec(command: string, logPath: string, idleMs: number): Promise<IdleWatchedResult>;
  protected abstract cleanup(context: PlatformRunContext): Promise<void>;

  async run(context: PlatformRunContext): Promise<PlatformTestResult> {
    const startedAt = performance.now();
    const envWarnings: string[] = [];
    const packages: PackageTestResult[] = [];
    const result = (infraError: string | null): PlatformTestResult => ({
      platform: this.platform,
      policy: this.policy,
      packages,
      envWarnings,
      infraError,
      ms: performance.now() - startedAt,
    });
    try {
      await this.prepare(context);
      await this.#install(context, envWarnings);
      const build = await this.exec(
        "bun run buildAkan",
        this.#logPath(context, "build"),
        PlatformTestTarget.installIdleMs,
      );
      if (build.exitCode !== 0) throw new Error(`buildAkan failed — see ${this.#logPath(context, "build")}`);
      for (const pkg of context.pkgs) {
        const logPath = this.#logPath(context, `test-${pkg.replaceAll("/", "__")}`);
        const run = await this.exec(
          `bun dist/pkgs/@akanjs/cli/index.js test ${pkg}`,
          logPath,
          PlatformTestTarget.testIdleMs,
        );
        const report = new BunTestReport(run.output);
        const status: PackageTestStatus =
          run.hung || run.timedOut ? "hung" : report.passed && run.exitCode === 0 ? "pass" : "fail";
        packages.push({ pkg, status, report, ms: run.ms, logPath });
        context.onProgress(`[${this.platform}] ${PlatformTestTarget.describe(packages.at(-1) as PackageTestResult)}`);
      }
      return result(null);
    } catch (error) {
      return result(error instanceof Error ? error.message : String(error));
    } finally {
      await this.cleanup(context).catch(() => undefined);
    }
  }

  static describe({ pkg, status, report, ms }: PackageTestResult) {
    const seconds = `${Math.round(ms / 1000)}s`;
    if (status === "hung") return `${pkg}: hung${report.lastFile ? ` in ${report.lastFile}` : ""} (${seconds})`;
    return `${pkg}: ${report.pass} pass / ${report.fail} fail${report.errors ? ` / ${report.errors} errors` : ""} (${seconds})`;
  }

  async #install(context: PlatformRunContext, envWarnings: string[]) {
    const logPath = this.#logPath(context, "install");
    const install = await this.exec("bun install --frozen-lockfile", logPath, PlatformTestTarget.installIdleMs);
    if (install.exitCode === 0) return;
    const failedPackages = [
      ...install.output.matchAll(
        /(?:pre|post)?install script from "([^"]+)" exited|failed to link binaries for package: (@?[^@\s]+)@/g,
      ),
    ].map((match) => match[1] ?? match[2] ?? "");
    const tolerable =
      failedPackages.length > 0 && failedPackages.every((pkg) => this.tolerateScriptFailures.includes(pkg));
    if (!tolerable) throw new Error(`bun install failed — see ${logPath}`);
    //* A failed lifecycle script makes bun skip linking the root `.bin`; a second pass without scripts links it.
    envWarnings.push(`install failed for ${failedPackages.join(", ")} — tolerated on ${this.platform}`);
    const relink = await this.exec(
      "bun install --frozen-lockfile --ignore-scripts",
      this.#logPath(context, "install-relink"),
      PlatformTestTarget.installIdleMs,
    );
    if (relink.exitCode !== 0) throw new Error(`bun install --ignore-scripts failed — see ${logPath}`);
  }

  #logPath(context: PlatformRunContext, name: string) {
    return path.join(context.logDir, this.platform, `${name}.log`);
  }

  protected static async spawnText(command: string[], stdin?: string) {
    const proc = Bun.spawn(command, {
      stdin: stdin === undefined ? "ignore" : new Response(stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }
}
