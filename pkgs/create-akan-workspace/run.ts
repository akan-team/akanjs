#!/usr/bin/env bun
import { spawn, type SpawnOptions } from "node:child_process";
import { realpathSync } from "node:fs";
import { constants } from "node:os";
import { delimiter } from "node:path";
import { BunVersionGuard } from "@akanjs/cli/bunVersionGuard";
import { normalizeNpmRegistryUrl } from "@akanjs/cli/npmRegistryUrl";
import { ShellOnlyEnv } from "@akanjs/devkit/util/shellOnlyEnv";
import { Command } from "commander";
import { engines } from "./package.json";

type SpawnCommand = typeof spawn;
interface PackageJson {
  version?: string;
}

class ChildEnd extends Error {
  readonly exitCode: number;

  constructor(
    command: string,
    code: number | null,
    readonly signal: NodeJS.Signals | null,
  ) {
    super(signal ? `${command} was stopped by ${signal}.` : `${command} ended with ${code}.`);
    this.exitCode = signal ? 128 + constants.signals[signal] : (code ?? 1);
  }
}

const spawnProcess = (spawnCommand: SpawnCommand, command: string, args: string[], options: SpawnOptions = {}) => {
  const proc = spawnCommand(command, args, { cwd: process.cwd(), stdio: "inherit", ...options });
  return new Promise((resolve, reject) => {
    proc.on("error", reject);
    proc.on("exit", (code, signal) => {
      if (code || signal) reject(new ChildEnd(command, code, signal));
      else resolve({ code, signal });
    });
  });
};
const readGlobalBinDir = () => {
  const result = Bun.spawnSync(["bun", "pm", "bin", "-g"], { stdout: "pipe", stderr: "ignore" });
  const binDir = result.stdout.toString().trim();
  return result.success && binDir ? binDir : undefined;
};
//? Windows spells the key `Path`, and a spread copy of process.env loses its case-insensitive lookup.
const getPathKey = (env: NodeJS.ProcessEnv) => Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
const isOnPath = (env: NodeJS.ProcessEnv, dir: string) => (env[getPathKey(env)] ?? "").split(delimiter).includes(dir);
const isInNodeModules = (file: string) => file.split(/[\\/]/).some((part) => part.toLowerCase() === "node_modules");
//? npx and npm scripts put a package's `node_modules/.bin` on PATH for that one run, so the shell afterwards lacks it.
//? A Bun linked from an npm package (`npm i -g bun`) counts as npm's too: a host that installs Bun that way runs on npm.
export const isBunOnLastingPath = (env: NodeJS.ProcessEnv) => {
  const PATH = (env[getPathKey(env)] ?? "")
    .split(delimiter)
    .filter((dir) => dir && !isInNodeModules(dir))
    .join(delimiter);
  const bun = Bun.which("bun", { PATH });
  return bun !== null && !isInNodeModules(realpathSync(bun));
};
const prependToPath = (env: NodeJS.ProcessEnv, dir: string | undefined): NodeJS.ProcessEnv => {
  if (!dir || isOnPath(env, dir)) return env;
  const pathKey = getPathKey(env);
  const current = env[pathKey];
  return { ...env, [pathKey]: current ? `${dir}${delimiter}${current}` : dir };
};

const getPackageVersion = async () => {
  const packageJson = (await Bun.file(new URL("./package.json", import.meta.url)).json()) as PackageJson;
  if (!packageJson.version) throw new Error("create-akan-workspace package version is missing");
  return packageJson.version;
};

const registryEnv = new ShellOnlyEnv(["AKAN_NPM_REGISTRY"]);

const registryFromShell = () => {
  for (const line of registryEnv.ignored()) console.warn(line);
  return registryEnv.get("AKAN_NPM_REGISTRY");
};

export const run = async ({
  argv = process.argv,
  spawnCommand = spawn,
  bunVersion = Bun.version,
  getGlobalBinDir = readGlobalBinDir,
  isBunOnPath = () => isBunOnLastingPath(process.env),
}: {
  argv?: string[];
  spawnCommand?: SpawnCommand;
  bunVersion?: string;
  getGlobalBinDir?: () => string | undefined;
  isBunOnPath?: () => boolean;
} = {}) => {
  const bunRefusal = BunVersionGuard.refusal(bunVersion, engines.bun, "create-akan-workspace");
  if (bunRefusal) {
    console.error(bunRefusal);
    process.exitCode = 1;
    return;
  }
  const program = new Command().name("create-akan-workspace");

  program
    .description("Installs the matching Akan CLI, then runs `akan create-workspace` with every other option given.")
    .argument("[org]", 'organization name, or "." to create the workspace in --dir itself')
    .option("-r, --registry <string>", "npm registry URL for installing Akan packages")
    .allowUnknownOption()
    .allowExcessArguments()
    .action(async (_org: string | undefined, options: { registry?: string }, command: Command) => {
      const packageVersion = await getPackageVersion();
      const registry = options.registry ?? registryFromShell();
      const registryUrl = registry ? normalizeNpmRegistryUrl(registry) : undefined;
      const registryArgs = registryUrl ? ["--registry", registryUrl] : [];
      const env = registryUrl
        ? { ...process.env, AKAN_NPM_REGISTRY: registryUrl, NPM_CONFIG_REGISTRY: registryUrl }
        : process.env;
      const spawnOptions = registryUrl ? { env } : {};
      await spawnProcess(
        spawnCommand,
        "bun",
        ["install", "-g", `@akanjs/cli@${packageVersion}`, ...registryArgs],
        spawnOptions,
      );
      //? `bun install -g` links `akan` into Bun's global bin, which is not on PATH when Bun itself came from npm.
      const globalBinDir = getGlobalBinDir();
      const bunOnPath = isBunOnPath();
      await spawnProcess(
        spawnCommand,
        "akan",
        [
          "create-workspace",
          ...command.args,
          ...(registryUrl ? [`--registry=${registryUrl}`] : []),
          ...(bunOnPath ? [] : [`--bun-dependency=${bunVersion}`]),
        ],
        { env: prependToPath(env, globalBinDir) },
      );
      if (!bunOnPath)
        console.warn(
          `\nBun ${bunVersion} here comes from npm, so \`akan\` cannot run from the shell. The workspace lists bun in its dependencies instead: from the workspace, run \`npm run build\`, \`npm start\` or \`npx akan <command>\`.`,
        );
      else if (globalBinDir && !isOnPath(process.env, globalBinDir))
        console.warn(
          `\nThe \`akan\` command was installed to ${globalBinDir}, which is not on your PATH. Add that directory to PATH to run \`akan\` from the workspace.`,
        );
    });

  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (!(error instanceof ChildEnd)) throw error;
    //? One that ended by itself has said why on this terminal; one that a signal ended had no chance to.
    if (error.signal) console.error(error.message);
    process.exitCode = error.exitCode;
  }
};
