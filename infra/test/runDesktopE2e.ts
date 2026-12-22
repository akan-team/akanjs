import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import path from "node:path";

/**
 * Runs the desktop suites (`pkgs/@akanjs/cli/application/desktop*.e2e.test.ts`): they build real desktop apps, open their
 * windows, and put releases of them on trial. On Linux it brings its own display (Xvfb) and session bus.
 *
 *   bun run testDesktopE2e                  on this host, or in a container when a Linux host lacks a package
 *   bun run testDesktopE2e --only=update    one of the suites (server, update)
 *   bun run testDesktopE2e --container      in the container, whatever the host has
 *   bun run testDesktopE2e --host           on this host or not at all
 *
 * The exit code keeps a host that cannot run them apart from a regression, as `testDevRegistryE2e` does:
 *   0  the suites passed
 *   1  a suite failed
 *   2  this Bun is not the one the root package.json pins (`engines.bun`)
 *   3  the host cannot build or show a desktop app: nothing ran, and the line above says what is missing
 */
class DesktopE2eRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #cli = path.join(DesktopE2eRun.#root, "pkgs/@akanjs/cli");
  static readonly #image = path.join(import.meta.dir, "desktop");
  static readonly #cache = path.join(DesktopE2eRun.#root, "local/desktop-e2e");
  static readonly #suites = { server: "desktopServer", update: "desktopUpdate" };
  static readonly #libraries = ["gtk+-3.0", "webkit2gtk-4.1"];
  static readonly #tools = ["cc", "git", "pkg-config", "xvfb-run", "xauth", "dbus-run-session", "mksquashfs", "pkill"];

  async run(args: string[]): Promise<number> {
    const suites = DesktopE2eRun.#suitesOf(args);
    const { engines } = (await Bun.file(path.join(DesktopE2eRun.#root, "package.json")).json()) as {
      engines?: { bun?: string };
    };
    if (engines?.bun !== Bun.version) {
      console.error(
        `[desktop-e2e] FAILED before running: this host runs Bun ${Bun.version} and package.json pins ${engines?.bun ?? "none"} (engines.bun).`,
      );
      return 2;
    }
    const missing = args.includes("--container") ? ["--container"] : DesktopE2eRun.#missing();
    if (!missing.length) return await DesktopE2eRun.#onHost(suites);
    const canContain = process.platform === "linux" && !args.includes("--host") && Bun.which("docker") !== null;
    if (canContain) {
      console.info(`[desktop-e2e] in a container (${missing.join(", ")})`);
      return await DesktopE2eRun.#inContainer(args);
    }
    const install =
      process.platform === "linux"
        ? `sudo xargs -a infra/test/desktop/packages.txt apt-get install -y --no-install-recommends, and Rust from https://rustup.rs; or install Docker`
        : "see `akan-native doctor`";
    console.error(`[desktop-e2e] SKIPPED, environment not ready: ${missing.join(", ")} missing (${install})`);
    return 3;
  }

  static #suitesOf(args: string[]) {
    const all = Object.keys(DesktopE2eRun.#suites) as (keyof typeof DesktopE2eRun.#suites)[];
    const only = args.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
    if (only === undefined) return all;
    const named = all.filter((suite) => only.split(",").includes(suite));
    if (!named.length) throw new Error(`--only takes ${all.join(", ")}, not "${only}"`);
    return named;
  }

  static #cargo() {
    const installed = path.join(homedir(), ".cargo/bin/cargo");
    return Bun.which("cargo") ?? (existsSync(installed) ? installed : null);
  }

  static #missing(): string[] {
    const missing = DesktopE2eRun.#cargo() ? [] : ["cargo"];
    if (process.platform !== "linux") return missing;
    missing.push(...DesktopE2eRun.#tools.filter((tool) => !Bun.which(tool)));
    if (missing.includes("pkg-config")) return [...missing, ...DesktopE2eRun.#libraries];
    const found = (library: string) => Bun.spawnSync(["pkg-config", "--exists", library]).success;
    return [...missing, ...DesktopE2eRun.#libraries.filter((library) => !found(library))];
  }

  static async #onHost(suites: (keyof typeof DesktopE2eRun.#suites)[]): Promise<number> {
    const linux = process.platform === "linux";
    //? The suites wipe their apps' data: on Linux it is kept apart from this user's own, runtime sockets included.
    const home = mkdtempSync(path.join(tmpdir(), "akan-desktop-e2e-"));
    const cargo = DesktopE2eRun.#cargo();
    const env = {
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      ...process.env,
      ...(cargo ? { PATH: `${path.dirname(cargo)}${path.delimiter}${process.env.PATH ?? ""}` } : {}),
      ...(linux ? { XDG_DATA_HOME: path.join(home, "data"), XDG_RUNTIME_DIR: home } : {}),
      AKAN_DESKTOP_E2E: "1",
    };
    let failed = false;
    try {
      for (const suite of suites) {
        const file = `./application/${DesktopE2eRun.#suites[suite]}.e2e.test.ts`;
        const run = [process.execPath, "test", "--isolate", file];
        const started = Date.now();
        const proc = Bun.spawn(linux ? ["xvfb-run", "-a", "dbus-run-session", "--", ...run] : run, {
          cwd: DesktopE2eRun.#cli,
          env,
          stdio: ["ignore", "inherit", "inherit"],
        });
        const passed = (await proc.exited) === 0;
        failed ||= !passed;
        console.info(
          `[desktop-e2e] ${suite} ${passed ? "passed" : "FAILED"} in ${Math.round((Date.now() - started) / 1000)}s`,
        );
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
    return failed ? 1 : 0;
  }

  //? A build reads its commit, and a linked worktree keeps its repository outside the checkout.
  static #gitVolume(): string[] {
    const found = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: DesktopE2eRun.#root,
      stderr: "ignore",
    });
    const repository = found.stdout.toString().trim();
    if (!repository || repository.startsWith(`${DesktopE2eRun.#root}/`)) return [];
    return ["--volume", `${repository}:${repository}:ro`];
  }

  static async #inContainer(args: string[]): Promise<number> {
    const image = "akanjs-desktop-e2e";
    const build = Bun.spawn(["docker", "build", "--tag", image, DesktopE2eRun.#image], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    if ((await build.exited) !== 0) {
      console.error("[desktop-e2e] SKIPPED, environment not ready: docker could not build infra/test/desktop");
      return 3;
    }
    const cache = DesktopE2eRun.#cache;
    for (const folder of ["home", "rustup", "cargo"]) mkdirSync(path.join(cache, folder), { recursive: true });
    const { uid, gid } = userInfo();
    const name = `${image}-${process.pid}`;
    const env = { HOME: `${cache}/home`, RUSTUP_HOME: `${cache}/rustup`, CARGO_HOME: `${cache}/cargo` };
    const inner = args.filter((arg) => arg !== "--container");
    const proc = Bun.spawn(
      [
        "docker",
        "run",
        "--rm",
        "--init",
        "--name",
        name,
        //? As this user, whose name dbus-daemon looks up: files a root container wrote would stay in the checkout.
        "--user",
        `${uid}:${gid}`,
        "--volume",
        "/etc/passwd:/etc/passwd:ro",
        "--volume",
        "/etc/group:/etc/group:ro",
        "--volume",
        `${DesktopE2eRun.#root}:${DesktopE2eRun.#root}`,
        ...DesktopE2eRun.#gitVolume(),
        "--volume",
        `${process.execPath}:/usr/local/bin/bun:ro`,
        ...Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
        "--workdir",
        DesktopE2eRun.#root,
        image,
        "bun",
        "infra/test/runDesktopE2e.ts",
        "--host",
        ...inner,
      ],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    const stop = () => void Bun.spawnSync(["docker", "kill", name], { stdout: "ignore", stderr: "ignore" });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return await proc.exited;
  }
}

process.exit(await new DesktopE2eRun().run(process.argv.slice(2)));
