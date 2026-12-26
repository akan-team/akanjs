import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "../../pkgs/@akanjs/native/packages/cli/src/api";
import { TERMINAL_LOG } from "../../pkgs/@akanjs/native/packages/cli/src/lib/log";
import type { MacosSigning } from "../../pkgs/@akanjs/native/packages/cli/src/lib/macossigning";
import { loadConfig } from "../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import {
  finderEnv,
  launchThroughLaunchServices,
  tailLines,
} from "../../pkgs/@akanjs/native/packages/cli/src/platforms/macosLaunch";
import { SelftestReport } from "./desktop/selftestReport";

interface BuiltPackage {
  app: string;
  pkg: string;
  isSigned: boolean;
}

/**
 * Builds the native sample app as a signed `.pkg`, installs it as device management does, runs the app's own self-test
 * from /Applications, opened as a double click opens it, and installs the next version while the app is open.
 *
 *   bun infra/test/runMacPackage.ts     a hosted macOS runner: it trusts certificates it made and installs as root
 *
 * A step that fails is told at the end, and the next ones go on with what there is: without a trusted certificate the
 * package is unsigned. The certificates are self-made, so this proves neither Apple's notarization nor what Gatekeeper
 * says of a download.
 */
class MacPackageRun {
  static readonly #sample = path.resolve(import.meta.dir, "../../pkgs/@akanjs/native/examples/sample");
  static readonly #limit = 300_000;
  static readonly #next = "9.9.9";
  static readonly #usage = { app: "codeSigning", installer: "1.2.840.113635.100.4.13" };

  readonly #problems: string[] = [];

  async run(): Promise<number> {
    if (process.platform !== "darwin" || !Bun.env.GITHUB_ACTIONS)
      throw new Error("this trusts certificates it makes and installs into /Applications: a hosted macOS runner only");
    const keys = await mkdtemp(path.join(tmpdir(), "mac-package-"));
    const signing = await this.#step("a certificate for the app", () => MacPackageRun.#certificate(keys, "app"));
    const pkgSigning = await this.#step("a certificate for the package", () =>
      MacPackageRun.#certificate(keys, "installer"),
    );
    const signed = signing && pkgSigning ? { signing, pkgSigning } : undefined;

    const { version } = (await loadConfig(MacPackageRun.#sample)).config.app;
    const first = await this.#build(version, signed);
    if (first) {
      const installed = path.join("/Applications", path.basename(first.app));
      if (existsSync(installed)) throw new Error(`${installed} is there already, so an install proves nothing`);
      await this.#step("the install", () => this.#install(first, installed));
      if (existsSync(installed)) {
        await this.#step("the self-test", () => this.#selftest(installed));
        const next = await this.#build(MacPackageRun.#next, signed);
        if (next) await this.#step("an upgrade under the open app", () => this.#upgrade(installed, version, next.pkg));
      }
    }
    for (const problem of this.#problems) console.error(`[mac-package] ${problem}`);
    console.info(`[mac-package] ${this.#problems.length ? "FAILED" : "passed"}`);
    return this.#problems.length ? 1 : 0;
  }

  async #step<Result>(name: string, run: () => Promise<Result>): Promise<Result | undefined> {
    console.info(`[mac-package] ${name}`);
    try {
      return await run();
    } catch (error) {
      this.#problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  async #build(
    version: string,
    signed?: { signing: MacosSigning; pkgSigning: MacosSigning },
  ): Promise<BuiltPackage | undefined> {
    const attempt = (keys: typeof signed) => async (): Promise<BuiltPackage> => {
      const { config, configPath } = await loadConfig(MacPackageRun.#sample);
      //? A debug build, as `akan-native test` makes it: only a debug build takes the self-test's switch from the
      //? environment.
      const { artifacts } = await build({
        appDir: MacPackageRun.#sample,
        config: { ...config, app: { ...config.app, version } },
        configPath,
        platform: "macos",
        profile: "debug",
        mode: "development",
        log: TERMINAL_LOG,
        macos: { ...keys, pkg: true },
      });
      const app = artifacts.find(({ kind }) => kind === "app")?.path;
      const pkg = artifacts.find(({ kind }) => kind === "installer")?.path;
      if (!app || !pkg) throw new Error("the build made no app and no .pkg");
      return { app, pkg, isSigned: !!keys };
    };
    const built = signed && (await this.#step(`a signed build of ${version}`, attempt(signed)));
    return built ?? (await this.#step(`an unsigned build of ${version}`, attempt(undefined)));
  }

  async #install({ app: built, pkg, isSigned }: BuiltPackage, installed: string) {
    const sh = MacPackageRun.#sh;
    const rights = async (file: string) => (await sh("stat", "-f", "%Sp %Su:%Sg", file)).trim();
    if (isSigned) {
      const signature = await this.#step("the package's signature", () => sh("pkgutil", "--check-signature", pkg));
      console.info(signature);
      if (!signature?.includes(MacPackageRun.#nameOf("installer")))
        this.#problems.push("the .pkg is not signed by its certificate");
    }
    const before = await rights("/Applications");
    console.info(await sh("sudo", "installer", "-verboseR", "-pkg", pkg, "-target", "/"));
    if (!existsSync(installed)) throw new Error(`the installer put no app at ${installed}`);
    await this.#step("the installed app's signature", () =>
      sh("/usr/bin/codesign", "--verify", "--deep", "--strict", installed),
    );
    const [after, app, foreign, unreadable] = [
      await rights("/Applications"),
      await rights(installed),
      await sh("find", installed, "!", "-user", "root"),
      await sh("find", installed, "!", "-perm", "-o=r"),
    ];
    this.#problems.push(
      ...(after === before ? [] : [`/Applications was ${before} and is ${after}`]),
      ...(app === "drwxr-xr-x root:wheel" ? [] : [`the installed app is ${app}`]),
      ...(foreign ? [`files that are not root's: ${foreign}`] : []),
      ...(unreadable ? [`files a person cannot read: ${unreadable}`] : []),
      ...(existsSync(built) ? [] : ["the installer took the app out of the build folder"]),
    );
  }

  async #selftest(installed: string) {
    let output = "";
    const reported = Promise.withResolvers<void>();
    const app = launchThroughLaunchServices(installed, await MacPackageRun.#executable(installed), {
      env: {
        AKAN_NATIVE_PUBLIC_SELFTEST: "1",
        AKAN_NATIVE_TEST_PANELS: "auto",
        AKAN_NATIVE_TEST_NO_THROTTLING: "1",
      },
      headless: false,
      onLine: (line) => {
        output += `${line}\n`;
        if (new SelftestReport(output).isWhole) reported.resolve();
      },
    });
    const limit = Bun.sleep(MacPackageRun.#limit).then(() => "no report in time");
    const ended = await Promise.race([reported.promise, app.exited.then(() => "the app ended"), limit]);
    app.stop();
    await Promise.race([app.exited, Bun.sleep(20_000)]);
    const report = new SelftestReport(output);
    if (ended) console.info(`${ended}\n${SelftestReport.withoutParts(output).slice(-80).join("\n")}`);
    report.print();
    this.#problems.push(...report.problems("pkg"));
  }

  /** The app opened by a person, which restarts itself once the installer put `pkg` in its place (upgrade.ts). */
  async #upgrade(installed: string, version: string, pkg: string) {
    const exe = await MacPackageRun.#executable(installed);
    const log = path.join(await mkdtemp(path.join(tmpdir(), "mac-package-upgrade-")), "app.log");
    await Bun.write(log, "");
    let output = "";
    const tail = tailLines(log, (line) => {
      output += `${line}\n`;
    });
    const says = async (text: string) => {
      const until = Date.now() + 120_000;
      while (!output.includes(`AKAN_NATIVE_UPGRADE ${text}`)) {
        if (Date.now() > until) throw new Error(`the open app never said "${text}"`);
        await Bun.sleep(250);
      }
    };
    try {
      const opened = Bun.spawn(["/usr/bin/open", "-n", "--stdout", log, "--stderr", log, installed], {
        env: finderEnv({ AKAN_NATIVE_PUBLIC_UPGRADE_CHECK: "1" }),
      });
      if ((await opened.exited) !== 0) throw new Error("the installed app does not open");
      await says(`started ${version}`);
      console.info(await MacPackageRun.#sh("sudo", "installer", "-verboseR", "-pkg", pkg, "-target", "/"));
      await says(`${version} replaced by ${MacPackageRun.#next}`);
      await says(`started ${MacPackageRun.#next}`);
    } finally {
      tail.stop();
      console.info(output.split("\n").slice(-40).join("\n"));
      await Bun.spawn(["/usr/bin/pkill", "-TERM", "-f", exe]).exited;
    }
  }

  static async #executable(installed: string): Promise<string> {
    const folder = path.join(installed, "Contents/MacOS");
    const [exe] = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: folder, absolute: true }));
    if (!exe) throw new Error(`${installed} holds no executable`);
    return exe;
  }

  static #nameOf(use: "app" | "installer") {
    return `akan-native test ${use}`;
  }

  /** A certificate of our own for `use`, trusted on this computer, as the .p12 a build signs with. */
  static async #certificate(dir: string, use: "app" | "installer"): Promise<MacosSigning> {
    const file = (extension: string) => path.join(dir, `${use}.${extension}`);
    const name = MacPackageRun.#nameOf(use);
    const password = crypto.randomUUID();
    await Bun.write(
      file("cnf"),
      `[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = ${name}
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,${MacPackageRun.#usage[use]}
`,
    );
    const [key, pem] = [file("key"), file("pem")];
    await MacPackageRun.#sh(
      ...["/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
      ...["-keyout", key, "-out", pem, "-config", file("cnf")],
    );
    await MacPackageRun.#sh(
      ...["/usr/bin/openssl", "pkcs12", "-export", "-inkey", key, "-in", pem, "-name", name],
      ...["-out", file("p12"), "-passout", `pass:${password}`],
    );
    await MacPackageRun.#sh(
      ...["sudo", "security", "add-trusted-cert", "-d", "-r", "trustRoot"],
      ...["-k", "/Library/Keychains/System.keychain", pem],
    );
    return { certificate: { path: file("p12"), password } };
  }

  static async #sh(...command: string[]): Promise<string> {
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    if ((await proc.exited) !== 0)
      throw new Error(`${command.slice(0, 3).join(" ")} … failed: ${(stderr || stdout).trim()}`);
    return stdout;
  }
}

process.exitCode = await new MacPackageRun().run();
