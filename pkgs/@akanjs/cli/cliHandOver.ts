import { statSync, writeSync } from "node:fs";
import path from "node:path";
import { isatty } from "node:tty";
import { WorkspaceVersions } from "@akanjs/devkit/command/workspaceVersions";

interface CliCall {
  /** The folder of the CLI that was started. */
  cliDir: string;
  argv: string[];
  workspaceRoot: string;
  env: { [name: string]: string | undefined };
}

interface WorkspaceCli {
  entry: string;
  version: string;
}

export interface HandOverPlan {
  /** The version of the CLI that was started. */
  own: string;
  /** The workspace's own CLI, where it takes the command. */
  cli: WorkspaceCli | null;
  /** Why the workspace's own CLI, which it lists, cannot take it. */
  problem?: string;
}

//* One global `akan` serves workspaces of any release: the command runs on the CLI the workspace has installed. No circle
//* can form, since the CLI that is started finds its own version there.
export class CliHandOver {
  static readonly #packageName = "@akanjs/cli";
  //? `bunx -p @akanjs/cli@<version> akan` and npx ask for one version by name; they install it in folders of these names.
  static readonly #askedByName = /[\\/](?:\.?bunx-[^\\/]*|_npx)[\\/]/;

  static plan({ cliDir, argv, workspaceRoot, env }: CliCall): HandOverPlan {
    const own = WorkspaceVersions.manifestAt(cliDir)?.version ?? "";
    const stay: HandOverPlan = { own, cli: null };
    if (!own || WorkspaceVersions.isAnyVersionCommand(argv[2]) || WorkspaceVersions.isOverridden(env)) return stay;
    if (CliHandOver.#askedByName.test(cliDir)) return stay;
    const localDir = WorkspaceVersions.dirOf(workspaceRoot, CliHandOver.#packageName);
    if (WorkspaceVersions.isLinked(localDir)) return stay;
    const cli = CliHandOver.#cliAt(localDir);
    if (!cli) return CliHandOver.#isListed(workspaceRoot) ? { ...stay, problem: CliHandOver.#missing(own) } : stay;
    //? A workspace moved halfway has an `akanjs` of this release and an older CLI: this one is the better match.
    if (cli.version === own || WorkspaceVersions.installedAkan(workspaceRoot) === own) return stay;
    return { own, cli };
  }

  /** Answers whether the command is done; on macOS and Linux it does not come back from starting the other CLI. */
  static async run(call: CliCall) {
    const { own, cli, problem } = CliHandOver.plan(call);
    if (problem) CliHandOver.#say(problem);
    if (!cli) return false;
    //? Read, not run: asking for a version is what a person does in a folder whose code they do not trust yet.
    if (call.argv[2] === "--version" || call.argv[2] === "-V") {
      console.info(cli.version);
      CliHandOver.#say(`global ${own}`);
      return true;
    }
    if (isatty(2)) CliHandOver.#say(`akan ${own} → ${cli.version}, this workspace's own`);
    process.exitCode = await CliHandOver.#start([...process.execArgv, cli.entry, ...call.argv.slice(2)]);
    return true;
  }

  //? `console.error` paints a line red on a terminal, and this is no error.
  static #say(line: string) {
    writeSync(2, `${line}\n`);
  }

  static async #start(args: string[]) {
    const command = [process.execPath, ...args];
    //? Replaces this process, so the terminal, the signals and the exit code need no passing on. Windows has none.
    if (process.platform !== "win32" && process.execve) process.execve(process.execPath, command, process.env);
    const child = Bun.spawn(command, { stdio: ["inherit", "inherit", "inherit"] });
    //? Ctrl+C reaches every process of the terminal: the other CLI decides what it means, and this one waits for it.
    for (const signal of ["SIGINT", "SIGHUP", "SIGBREAK"] as const) process.on(signal, () => undefined);
    process.on("SIGTERM", () => child.kill("SIGTERM"));
    return await child.exited;
  }

  static #cliAt(packageDir: string): WorkspaceCli | null {
    const { version, bin } = WorkspaceVersions.manifestAt(packageDir) ?? {};
    const file = typeof bin === "string" ? bin : bin?.akan;
    if (!version || !file) return null;
    const entry = path.join(packageDir, file);
    return statSync(entry, { throwIfNoEntry: false })?.isFile() ? { entry, version } : null;
  }

  static #isListed(workspaceRoot: string) {
    const { dependencies, devDependencies } = WorkspaceVersions.manifestAt(workspaceRoot) ?? {};
    const wanted = devDependencies?.[CliHandOver.#packageName] ?? dependencies?.[CliHandOver.#packageName];
    return !!wanted && !/^(?:workspace|link|file):/.test(wanted);
  }

  static #missing(own: string) {
    return `This workspace lists @akanjs/cli, and node_modules has no whole copy of it: run \`bun install\`. Until then akan ${own} runs here.`;
  }
}
