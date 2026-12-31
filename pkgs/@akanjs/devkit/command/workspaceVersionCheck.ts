import { shellWord } from "akanjs/server/lifecycle/hostPlatform";
import type { TargetOption } from "./targetMeta";
import { WorkspaceVersions } from "./workspaceVersions";

interface Mismatch {
  args: string[];
  cliVersion: string;
  installed: string;
  pinnedCli: string | null;
  rerun: string;
  update: string;
}

export class WorkspaceVersionCheck {
  static readonly #infoFlags = new Set(["--help", "-h", "--version", "-V"]);
  static readonly #updateTags = new Set(["dev", "canary", "beta", "rc", "alpha"]);

  static warning(cliVersion: string | undefined, argv: string[], workspaceRoot: string) {
    const awaited = WorkspaceVersionCheck.#judges(argv) ? WorkspaceVersions.awaitedAkan(workspaceRoot) : null;
    if (awaited)
      return `package.json asks for akanjs ${awaited}, and ${WorkspaceVersions.installedAkan(workspaceRoot)} is installed: run \`bun install\`, then the same command again.`;
    const mismatch = WorkspaceVersionCheck.#mismatchOf(cliVersion, argv, workspaceRoot);
    if (!mismatch) return null;
    const { cliVersion: cli, installed, pinnedCli, rerun, update } = mismatch;
    const lines = [
      `This akan is @akanjs/cli ${cli}, but this workspace has akanjs ${installed}: what it generates may not match the installed framework.`,
      `Run the matching CLI: ${rerun}`,
    ];
    if (Bun.semver.order(cli, installed) > 0)
      lines.push(`Or move the workspace and this CLI to the newest release of the line together: ${update}`);
    else if (pinnedCli !== installed)
      lines.push(`Pin it so \`bunx akan\` runs it: bun add -d @akanjs/cli@${installed}`);
    return lines.join("\n");
  }

  static refusal(
    cliVersion: string | undefined,
    argv: string[],
    workspaceRoot: string,
    env: { [name: string]: string | undefined } = process.env,
  ) {
    const mismatch = WorkspaceVersionCheck.#mismatchOf(cliVersion, argv, workspaceRoot);
    if (!mismatch || WorkspaceVersions.isOverridden(env)) return null;
    const { args, cliVersion: cli, installed, rerun, update } = mismatch;
    if (WorkspaceVersionCheck.#lineOf(cli) === WorkspaceVersionCheck.#lineOf(installed)) return null;
    //? An older CLI is not told `akan update`: it resolves the tag this CLI came from and could move akanjs back.
    const realign =
      Bun.semver.order(cli, installed) > 0
        ? `Move the workspace and this CLI to one release together: ${update}`
        : `Install the CLI this workspace was moved to: bun add -g @akanjs/cli@${installed}`;
    return [
      `This akan is @akanjs/cli ${cli}, but this workspace has akanjs ${installed}, another major.minor, so \`akan ${args[0]}\` is refused: it writes to the workspace, and what it writes would not match the installed framework.`,
      realign,
      `Or run the matching CLI once: ${rerun}`,
      `Or set ${WorkspaceVersions.overrideEnv}=1 to run it anyway.`,
    ].join("\n");
  }

  static readsOnly(targetOption: TargetOption, values: { [name: string]: unknown }) {
    const { readOnly = false } = targetOption;
    return typeof readOnly === "function" ? readOnly(values) : readOnly;
  }

  static #judges(argv: string[]) {
    const args = argv.slice(2);
    return (
      !WorkspaceVersions.isAnyVersionCommand(args[0]) && !args.some((arg) => WorkspaceVersionCheck.#infoFlags.has(arg))
    );
  }

  static #mismatchOf(cliVersion: string | undefined, argv: string[], workspaceRoot: string): Mismatch | null {
    const args = argv.slice(2);
    if (!cliVersion || !WorkspaceVersionCheck.#judges(argv)) return null;
    const installed = WorkspaceVersions.installedAkan(workspaceRoot);
    if (!installed || installed === cliVersion) return null;
    const cliDir = WorkspaceVersions.dirOf(workspaceRoot, "@akanjs/cli");
    const pinnedCli = WorkspaceVersions.manifestAt(cliDir)?.version ?? null;
    const runner = pinnedCli === installed ? ["bunx"] : ["bunx", "-p", `@akanjs/cli@${installed}`];
    const rerun = [...runner, "akan", ...args].map((arg) => shellWord(arg)).join(" ");
    const [, prerelease = ""] = cliVersion.split("-");
    const tag = prerelease.split(".")[0];
    const update = `akan update${WorkspaceVersionCheck.#updateTags.has(tag) ? ` --tag ${tag}` : ""}`;
    return { args, cliVersion, installed, pinnedCli, rerun, update };
  }

  static #lineOf(version: string) {
    return version.split("-")[0]?.split(".").slice(0, 2).join(".");
  }
}
