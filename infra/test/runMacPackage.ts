import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "../../pkgs/@akanjs/native/packages/cli/src/api";
import { TERMINAL_LOG } from "../../pkgs/@akanjs/native/packages/cli/src/lib/log";
import type { MacosSigning } from "../../pkgs/@akanjs/native/packages/cli/src/lib/macossigning";
import { loadConfig } from "../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { launchThroughLaunchServices } from "../../pkgs/@akanjs/native/packages/cli/src/platforms/macosLaunch";
import { SelftestReport } from "./desktop/selftestReport";

/**
 * Builds the native sample app as a signed `.pkg`, installs it as device management does, and runs the app's own
 * self-test from /Applications, opened as a double click opens it.
 *
 *   bun infra/test/runMacPackage.ts     a hosted macOS runner: it trusts certificates it made and installs as root
 *
 * The certificates are self-made, so this proves neither Apple's notarization nor what Gatekeeper says of a download.
 */
class MacPackageRun {
  static readonly #sample = path.resolve(import.meta.dir, "../../pkgs/@akanjs/native/examples/sample");
  static readonly #limit = 300_000;
  static readonly #usage = { app: "codeSigning", installer: "1.2.840.113635.100.4.13" };

  async run(): Promise<number> {
    if (process.platform !== "darwin" || !Bun.env.GITHUB_ACTIONS)
      throw new Error("this trusts certificates it makes and installs into /Applications: a hosted macOS runner only");
    const keys = await mkdtemp(path.join(tmpdir(), "mac-package-"));
    //? Without it add-trusted-cert wants a person's password in a dialog, for root too.
    await MacPackageRun.#sh("sudo", "security", "authorizationdb", "write", "com.apple.trust-settings.admin", "allow");
    const { config, configPath } = await loadConfig(MacPackageRun.#sample);
    //? A debug build, as `akan-native test` makes it: only a debug build takes the self-test's switch from the
    //? environment.
    const { artifacts } = await build({
      appDir: MacPackageRun.#sample,
      config,
      configPath,
      platform: "macos",
      profile: "debug",
      mode: "development",
      log: TERMINAL_LOG,
      macos: {
        signing: await MacPackageRun.#certificate(keys, "app"),
        pkg: true,
        pkgSigning: await MacPackageRun.#certificate(keys, "installer"),
      },
    });
    const built = artifacts.find(({ kind }) => kind === "app")?.path;
    const pkg = artifacts.find(({ kind }) => kind === "installer")?.path;
    if (!built || !pkg) throw new Error("the build made no app and no .pkg");

    const installed = path.join("/Applications", path.basename(built));
    const problems = await MacPackageRun.#install(pkg, built, installed);
    problems.push(...(await MacPackageRun.#selftest(installed)));
    for (const problem of problems) console.error(`[mac-package] ${problem}`);
    console.info(`[mac-package] ${problems.length ? "FAILED" : "passed"}`);
    return problems.length ? 1 : 0;
  }

  static async #install(pkg: string, built: string, installed: string): Promise<string[]> {
    const sh = MacPackageRun.#sh;
    const rights = async (file: string) => (await sh("stat", "-f", "%Sp %Su:%Sg", file)).trim();
    if (existsSync(installed)) throw new Error(`${installed} is there already, so an install proves nothing`);
    const signature = await sh("pkgutil", "--check-signature", pkg);
    console.info(signature);
    const before = await rights("/Applications");
    console.info(await sh("sudo", "installer", "-verboseR", "-pkg", pkg, "-target", "/"));
    if (!existsSync(installed)) return [`the installer put no app at ${installed}`];
    await sh("codesign", "--verify", "--deep", "--strict", installed);
    const [after, app, foreign, unreadable] = [
      await rights("/Applications"),
      await rights(installed),
      await sh("find", installed, "!", "-user", "root"),
      await sh("find", installed, "!", "-perm", "-o=r"),
    ];
    return [
      ...(signature.includes(MacPackageRun.#nameOf("installer")) ? [] : ["the .pkg is not signed by its certificate"]),
      ...(after === before ? [] : [`/Applications was ${before} and is ${after}`]),
      ...(app === "drwxr-xr-x root:wheel" ? [] : [`the installed app is ${app}`]),
      ...(foreign ? [`files that are not root's: ${foreign}`] : []),
      ...(unreadable ? [`files a person cannot read: ${unreadable}`] : []),
      ...(existsSync(built) ? [] : ["the installer took the app out of the build folder"]),
    ];
  }

  static async #selftest(installed: string): Promise<string[]> {
    const [exe] = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: path.join(installed, "Contents/MacOS") }));
    if (!exe) return [`${installed} holds no executable`];
    let output = "";
    const reported = Promise.withResolvers<void>();
    const app = launchThroughLaunchServices(installed, path.join(installed, "Contents/MacOS", exe), {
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
    const report = new SelftestReport(output);
    if (ended) console.info(`${ended}\n${SelftestReport.withoutParts(output).slice(-80).join("\n")}`);
    report.print();
    return report.problems("pkg");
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
