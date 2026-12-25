import path from "node:path";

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
  static readonly #part = /AKAN_NATIVE_SELFTEST_PART \d+\/(\d+) ([A-Za-z0-9+/=]+)/;
  static readonly #app = { id: "com.akanjs.sample", scheme: "akansample", check: "updates of a package (UP-1)" };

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
    const { id, scheme, check } = DebPackageRun.#app;
    const proc = Bun.spawn(
      [
        ...["docker", "run", "--rm", "--init", "--shm-size=1g"],
        ...["--volume", `${file}:/app.deb:ro`],
        ...["--volume", `${path.join(import.meta.dir, "desktop/debSession.sh")}:/debSession.sh:ro`],
        ...[image, "bash", "/debSession.sh", id, scheme],
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const lines = (await new Response(proc.stdout).text()).split("\n");
    const exitCode = await proc.exited;
    const parts = lines.flatMap((line) => {
      const [, total, chunk] = DebPackageRun.#part.exec(line) ?? [];
      return chunk ? [{ total: Number(total), chunk }] : [];
    });
    for (const line of lines) if (!DebPackageRun.#part.test(line)) console.info(line);
    const ended = exitCode === 0 ? [] : [`the container ended with ${exitCode}`];
    if (!parts.length || parts.length !== parts[0]?.total)
      return [...ended, "the installed app gave no whole self-test report"];
    const { results } = JSON.parse(
      Buffer.from(parts.map(({ chunk }) => chunk).join(""), "base64").toString("utf8"),
    ) as {
      results: { name: string; ok: boolean; detail?: string }[];
    };
    for (const { name, ok, detail } of results)
      console.info(`  ${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
    return [
      ...ended,
      ...results.filter(({ ok }) => !ok).map(({ name, detail }) => `${name}: ${detail ?? "failed"}`),
      ...(results.some(({ name, detail }) => name === check && detail === "deb")
        ? []
        : [`"${check}" did not run as in a .deb`]),
    ];
  }
}

process.exitCode = await new DebPackageRun().run();
