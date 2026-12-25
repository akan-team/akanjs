import path from "node:path";
import { SelftestReport } from "./desktop/selftestReport";

/**
 * Builds the native sample app as a `.deb`, and installs, runs and removes it in clean containers of the systems it is
 * for: they have no WebKitGTK, which the package has to bring. The app's own self-test runs from the installed package,
 * after an AppImage of it left its entries, and the package is upgraded while the app is open.
 *
 *   bun infra/test/runDebPackage.ts     Linux with Docker and what a desktop build needs (infra/test/desktop/packages.txt)
 *
 * The app needs the C library of the computer that built it, so a build on a newer Ubuntu fails on Debian 12.
 */
class DebPackageRun {
  static readonly #native = path.resolve(import.meta.dir, "../../pkgs/@akanjs/native");
  static readonly #images = ["debian:12", "ubuntu:24.04"];
  static readonly #app = { id: "com.akanjs.sample", scheme: "akansample" };

  async run(): Promise<number> {
    //? A debug build in the development mode, as `akan-native test` makes it: only a debug build takes the self-test's
    //? switch from the environment.
    const options = ["--app", "examples/sample", "--debug", "--mode", "development", "--package", "deb"];
    const build = Bun.spawn(["bun", "run", "akan-native", "build", "linux", ...options], {
      cwd: DebPackageRun.#native,
      stdio: ["ignore", "inherit", "inherit"],
    });
    if ((await build.exited) !== 0) return 1;
    const built = path.join(DebPackageRun.#native, "examples/sample/.akan/native/build/linux");
    const [file] = await Array.fromAsync(new Bun.Glob("*.deb").scan({ cwd: built, absolute: true }));
    if (!file) throw new Error(`${built} holds no .deb`);
    let failed = false;
    for (const image of DebPackageRun.#images) {
      const problems = await DebPackageRun.#inImage(image, file);
      for (const problem of problems) console.error(`[deb-package] ${image}: ${problem}`);
      console.info(`[deb-package] ${image} ${problems.length ? "FAILED" : "passed"}`);
      failed ||= problems.length > 0;
    }
    return failed ? 1 : 0;
  }

  static async #inImage(image: string, file: string): Promise<string[]> {
    const { id, scheme } = DebPackageRun.#app;
    const proc = Bun.spawn(
      [
        ...["docker", "run", "--rm", "--init", "--shm-size=1g"],
        ...["--volume", `${file}:/app.deb:ro`],
        ...["--volume", `${path.join(import.meta.dir, "desktop/debSession.sh")}:/debSession.sh:ro`],
        ...[image, "bash", "/debSession.sh", id, scheme],
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const output = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    for (const line of SelftestReport.withoutParts(output)) console.info(line);
    const report = new SelftestReport(output);
    report.print();
    return [...(exitCode === 0 ? [] : [`the container ended with ${exitCode}`]), ...report.problems("deb")];
  }
}

process.exitCode = await new DebPackageRun().run();
