import path from "node:path";
import { Logger } from "akanjs/common";
import { shellWord } from "akanjs/server/lifecycle/hostPlatform";
import chalk from "chalk";
import { type Command, type CommanderError, program } from "commander";
import { AppExecutor, Executor, LibExecutor, ModuleExecutor, PkgExecutor, WorkspaceExecutor } from "../executors";
import { camelToKebabCase } from "../util/camelToKebabCase";
import { CliError } from "../util/cliError";
import { ErrorReport } from "../util/errorReport";
// Never the root barrel: it drags ink, ssh2 and the cloud stack into every command process.
import { FileSys, getDirname } from "../util/fileSys";
import { DevEnv } from "../workspace/devEnv";
import type { PackageJson } from "../workspace/types";
import {
  type ArgMeta,
  type CommandContext,
  type EnumChoice,
  type EnumChoices,
  getArgMetas,
  type InternalArgMeta,
  type OrderedValue,
} from "./argMeta";
import { CommandContainer } from "./dependencyBuilder";
import { spellFlagValues } from "./flagWords";
import { formatCommandHelp, formatHelp, usageArgsOf } from "./helpFormatter";
import { getInternalArgumentValue, internalArgTypes, operandListOf } from "./internalArgs";
import { assertPromptable, confirm, input, type RerunOf, select } from "./prompt";
import {
  type CommandCls,
  getTargetCommandNames,
  getTargetMetas,
  type TargetFailure,
  type TargetOption,
} from "./targetMeta";
import { WorkspaceVersionCheck } from "./workspaceVersionCheck";
import { WorkspaceVersions } from "./workspaceVersions";

const loggedCliErrorObjects = new WeakSet<object>();
const answeredCliErrors = new WeakSet<object>();
const loggedCliErrorMessages = new Set<string>();

export const markCliErrorPrinted = (error: unknown) => {
  if (typeof error !== "object" || error === null) return;
  loggedCliErrorObjects.add(error);
  answeredCliErrors.add(error);
};

const printCliError = (error: unknown, stream: "log" | "error" = "log") => {
  if (typeof error === "object" && error !== null) {
    if (loggedCliErrorObjects.has(error)) return;
    loggedCliErrorObjects.add(error);
  }
  const message = error instanceof Error ? ErrorReport.format(error) || error.name : CliError.messageOf(error);
  if (loggedCliErrorMessages.has(message)) return;
  loggedCliErrorMessages.add(message);
  Logger.rawLog(`\n${chalk.red(message)}`, undefined, stream);
};

//? The default counts: `akan mcp-call` answers JSON only.
const asksJson = (argMetas: (ArgMeta | InternalArgMeta)[], opt: Record<string, unknown>) =>
  argMetas.some((argMeta) => {
    if (argMeta.type !== "Option") return false;
    const value = opt[argMeta.name] ?? argMeta.argsOption.default;
    if (argMeta.name === "json") return value === true || value === "true";
    return argMeta.name === "format" && value === "json";
  });

//* Waits for stdout to take the line: the CLI exits right after, and an exit drops what a pipe still buffers.
const writeJsonFailure = async (error: unknown) => {
  if (typeof error === "object" && error !== null && answeredCliErrors.has(error)) return;
  const line = `${JSON.stringify(CliError.failureOf(error))}\n`;
  await new Promise<void>((resolve) => process.stdout.write(line, () => resolve()));
};

const failureReporterOf =
  (json: boolean, onFailure: TargetOption["onFailure"], failure: TargetFailure) => async (error: unknown) => {
    if (onFailure) await onFailure(error, failure);
    else if (json) await writeJsonFailure(error);
  };

//? commander refuses a flag, an argument or a command before any action runs, having printed why to stderr.
//? Thrown, not exited: the failure path awaits onFailure, and an exit drops what a pipe still buffers.
const usageRefusalOf = (error: CommanderError, hint = "") => {
  if (error.exitCode === 0) process.exit(0);
  if (hint) process.stderr.write(`${hint}\n`);
  const refused = new CliError("usage", `${error.message.replace(/^error: /, "")}${hint ? ` ${hint}` : ""}`);
  loggedCliErrorObjects.add(refused);
  return refused;
};

export const excessArgumentHintOf = (commandName: string, argMetas: (ArgMeta | InternalArgMeta)[]) =>
  `\`akan ${commandName}\` takes ${usageArgsOf(argMetas).join(" ") || "no argument"}: see \`akan ${commandName} --help\`.`;

let orderedPlace = 0;

export const handleOption = (programCommand: Command, argMeta: ArgMeta) => {
  const {
    type,
    flag = argMeta.name.slice(0, 1).toLowerCase(),
    desc = argMeta.name,
    example,
    enum: enumChoices,
    ask,
  } = argMeta.argsOption;
  const kebabName = camelToKebabCase(argMeta.name);
  const choices = enumChoices && typeof enumChoices !== "function" ? normalizeEnumChoices(enumChoices) : null;
  const flags = `-${flag}, --${kebabName}${type === "boolean" ? " [boolean]" : ` <${kebabName}>`}`;
  const description = `${desc}${ask ? ` (${ask})` : ""}${example ? ` (example: ${example})` : ""}${choices ? ` (choices: ${choices.map((choice) => choice.name).join(", ")})` : ""}`;
  if (argMeta.argsOption.multiple)
    programCommand.option(flags, description, (value: string, previous: ListedValue[] = []) => [
      ...previous,
      argMeta.argsOption.ordered ? { at: orderedPlace++, value } : value,
    ]);
  else programCommand.option(flags, description);
  if (type === "boolean" && argMeta.argsOption.default === true)
    programCommand.option(`--no-${kebabName}`, `turn off --${kebabName}`);
  return programCommand;
};
const handleArgument = (programCommand: Command, argMeta: ArgMeta) => {
  const kebabName = camelToKebabCase(argMeta.name);
  programCommand.argument(
    `[${kebabName}${argMeta.argsOption.multiple ? "..." : ""}]`,
    `${argMeta.argsOption.desc}${argMeta.argsOption.example ? ` (example: ${argMeta.argsOption.example})` : ""}`,
  );
  return programCommand;
};

const convertArgValue = (value: string | boolean, type: "string" | "number" | "boolean") => {
  if (type === "string") return value as string;
  else if (type === "number") return Number(value);
  else return value === true || value === "true";
};

type ListedValue = string | OrderedValue;

const convertListedValue = (listed: ListedValue, type: "string" | "number" | "boolean") =>
  typeof listed === "string"
    ? convertArgValue(listed, type)
    : { at: listed.at, value: convertArgValue(listed.value, type) };

const givenOptionsOf = (argMetas: (ArgMeta | InternalArgMeta)[], opt: Record<string, unknown>) => {
  const given: TargetFailure["given"] = {};
  for (const argMeta of argMetas) {
    if (argMeta.type !== "Option" || opt[argMeta.name] === undefined) continue;
    const type = argMeta.argsOption.type ?? "string";
    const value = opt[argMeta.name] as string | boolean | ListedValue[];
    given[argMeta.name] = Array.isArray(value)
      ? value.map((each) => convertListedValue(each, type))
      : convertArgValue(value, type);
  }
  return given;
};

const argValuesOf = (argMetas: (ArgMeta | InternalArgMeta)[], cmdArgs: unknown[], opt: Record<string, unknown>) => {
  const values = givenOptionsOf(argMetas, opt);
  for (const argMeta of argMetas) {
    if (argMeta.type === "Argument") values[argMeta.name] = cmdArgs[argMeta.idx] ?? argMeta.argsOption.default;
    else if (argMeta.type === "Option") values[argMeta.name] ??= argMeta.argsOption.default;
  }
  return values;
};

const resolvedValuesOf = (argMetas: (ArgMeta | InternalArgMeta)[], commandArgs: unknown[]) =>
  Object.fromEntries(
    argMetas.flatMap((argMeta) =>
      argMeta.type === "Option" || argMeta.type === "Argument" ? [[argMeta.name, commandArgs[argMeta.idx]]] : [],
    ),
  );

const versionGateOf = (cliVersion: string | undefined) => {
  let warning = WorkspaceVersionCheck.warning(cliVersion, process.argv, process.cwd());
  const refusal = WorkspaceVersionCheck.refusal(cliVersion, process.argv, process.cwd());
  return (targetOption: TargetOption, values: { [name: string]: unknown }) => {
    if (refusal && !WorkspaceVersionCheck.readsOnly(targetOption, values)) throw new CliError("refused", refusal);
    if (warning) Logger.rawLog(chalk.yellow(`\n${warning}`), undefined, "error");
    warning = null;
  };
};

const normalizeEnumChoices = (enumChoices: EnumChoices) =>
  enumChoices.map((choice: EnumChoice) =>
    typeof choice === "object"
      ? { value: choice.value, name: choice.label }
      : { value: choice, name: choice.toString() },
  );

const argLabelOf = (argMeta: ArgMeta) =>
  argMeta.type === "Option" ? `option '--${camelToKebabCase(argMeta.name)}'` : `argument '${argMeta.name}'`;

// A DynamicEnum is not checked: it resolves against a context the internal args have not populated yet.
// Compared as strings: the value is still commander's raw string while a numeric choice list holds numbers.
const assertEnumChoice = (argMeta: ArgMeta, value: unknown) => {
  const enumChoices = argMeta.argsOption.enum;
  if (!enumChoices || typeof enumChoices === "function") return;
  const choices = normalizeEnumChoices(enumChoices);
  if (choices.some((choice) => String(choice.value) === String(value))) return;
  throw new CliError(
    "usage",
    `${argLabelOf(argMeta)} argument '${String(value)}' is invalid. Allowed choices are ${choices.map((choice) => choice.name).join(", ")}.`,
  );
};

const assertTypedValue = ({ type }: ArgMeta["argsOption"], label: string, value: unknown) => {
  const text = String(value);
  if (type === "boolean" && text !== "true" && text !== "false")
    throw new CliError("usage", `${label} takes true or false, not '${text}'.`);
  if (type === "number" && (!text.trim() || Number.isNaN(Number(text))))
    throw new CliError("usage", `${label} takes a number, not '${text}'.`);
};

const assertGivenValue = (argMeta: ArgMeta, value: unknown) => {
  assertEnumChoice(argMeta, value);
  assertTypedValue(argMeta.argsOption, argLabelOf(argMeta), value);
};

const inputMessageOf = ({ name, argsOption: { desc, example, ask } }: ArgMeta) =>
  ask ? `${ask}: ` : desc ? `${desc}: ` : `Enter the ${name} value${example ? ` (example: ${example})` : ""}: `;

export const getOptionValue = async (argMeta: ArgMeta, opt: Record<string, unknown>, context: CommandContext) => {
  const {
    name,
    argsOption: { enum: enumChoices, default: defaultValue, type, desc, nullable, ask, multiple },
  } = argMeta;
  if (multiple) {
    const values = (opt[argMeta.name] as ListedValue[] | undefined) ?? [];
    for (const each of values) assertGivenValue(argMeta, typeof each === "string" ? each : each.value);
    return values.map((each) => convertListedValue(each, type ?? "string"));
  }
  if (opt[argMeta.name] !== undefined) {
    assertGivenValue(argMeta, opt[argMeta.name]);
    return convertArgValue(opt[argMeta.name] as string, type ?? "string");
  } else if (defaultValue !== undefined) return defaultValue;
  //? Before the choices: a nullable option left out means something (`--arch`: this computer's), so it is not asked.
  else if (nullable) return null;

  if (enumChoices) {
    const choices = normalizeEnumChoices(
      (typeof enumChoices === "function" ? await enumChoices(context) : enumChoices) ?? [],
    );
    if (choices.length === 1) return choices[0]?.value;
    assertPromptable(`Missing ${argLabelOf(argMeta)}`, { choices: choices.map((choice) => choice.value) });
    return await select({ message: ask ?? desc ?? `Select the ${name} value`, choices });
  }
  assertPromptable(`Missing ${argLabelOf(argMeta)}`);
  if (type === "boolean") {
    const message = ask ?? desc ?? `Do you want to set ${name}? ${desc ? ` (${desc})` : ""}: `;
    return await confirm({ message });
  } else return convertArgValue(await input({ message: inputMessageOf(argMeta) }), type ?? "string");
};

export const getArgumentValue = async (argMeta: ArgMeta, value: string | string[] | undefined) => {
  const { default: defaultValue, type, nullable } = argMeta.argsOption;
  if (argMeta.argsOption.multiple) {
    const values = operandListOf(value);
    for (const each of values) assertGivenValue(argMeta, each);
    return values.map((each) => convertArgValue(each, type ?? "string"));
  }
  const given = Array.isArray(value) ? value[0] : value;
  if (given !== undefined) {
    assertGivenValue(argMeta, given);
    return convertArgValue(given, type ?? "string");
  } else if (defaultValue !== undefined) return defaultValue;
  else if (nullable) return null;
  const { enum: enumChoices } = argMeta.argsOption;
  assertPromptable(`Missing ${argLabelOf(argMeta)}`, {
    choices:
      enumChoices && typeof enumChoices !== "function"
        ? normalizeEnumChoices(enumChoices).map(({ value }) => value)
        : [],
  });
  return convertArgValue(await input({ message: inputMessageOf(argMeta) }), type ?? "string");
};

const assignCommandContext = (context: CommandContext, argMeta: ArgMeta | InternalArgMeta, value: unknown) => {
  if (value instanceof AppExecutor) context.app = value;
  else if (value instanceof LibExecutor) context.lib = value;
  else if (value instanceof PkgExecutor) context.pkg = value;
  else if (value instanceof ModuleExecutor) context.module = value;
  else if (value instanceof Executor) context.exec = value;
  if (argMeta.type === "Argument" || argMeta.type === "Option") context.values[argMeta.name] = value;
  else context.values[argMeta.type.toLowerCase()] = value;
};

//? Not `.env`, which a fresh clone lacks; an app or a package folder has a package.json and tsconfig.json of its own.
const assertCurrentDirectoryIsWorkspaceRoot = async () => {
  const cwd = process.cwd();
  const [hasPackageJson, hasTsConfig, ...hasMemberDirs] = await Promise.all([
    FileSys.fileExists(`${cwd}/package.json`),
    FileSys.fileExists(`${cwd}/tsconfig.json`),
    ...["apps", "libs", "pkgs"].map((dir) => FileSys.dirExists(`${cwd}/${dir}`)),
  ]);
  if (hasPackageJson && hasTsConfig && hasMemberDirs.some(Boolean)) return;

  throw new CliError(
    "usage",
    [
      "Akan CLI commands must be run from the workspace root.",
      `Current directory: ${cwd}`,
      "Move to the directory that contains package.json, tsconfig.json, and an apps/, libs/ or pkgs/ folder, then run the command again.",
    ].join("\n"),
  );
};

export const enterWorkspaceRoot = async () => {
  await assertCurrentDirectoryIsWorkspaceRoot();
  DevEnv.defaultCloneToLocal(process.cwd());
};

//? Commander fills operands left to right, so every operand before an empty slot was given.
export const rerunCommandOf =
  (argv: readonly string[], operands: readonly unknown[], slot: number): RerunOf =>
  (target) => {
    const [commandName = "", ...words] = argv;
    let at = 0;
    for (const operand of operands.slice(0, slot)) if (typeof operand === "string") at = words.indexOf(operand, at) + 1;
    const given = operands[slot];
    const givenAt = typeof given === "string" ? words.indexOf(given, at) : -1;
    const rerun = words.map((word) => shellWord(word));
    if (givenAt >= 0) rerun.splice(givenAt, 1, target);
    else rerun.splice(at, 0, target);
    return ["akan", commandName, ...rerun].join(" ");
  };

//? `process.exit` drops what a pipe has not taken yet, and a reader slower than the command got the first 64 KB of its
//? report. Only `end` calls back once it is all handed over; Bun calls back an empty `write` at once.
const handOverOutput = async () => {
  await Promise.all(
    [process.stdout, process.stderr].map((stream) => new Promise<void>((resolve) => stream.end(() => resolve()))),
  );
};

const cliFailureOf = () => {
  let failing = false;
  const failure = {
    exitCode: 1,
    usageExitCode: undefined as number | undefined,
    stream: "log" as "log" | "error",
    report: async (_error: unknown) => {},
    exitCodeOf: (error: unknown) => {
      const { usageExitCode } = failure;
      if (usageExitCode !== undefined && error instanceof CliError && CliError.usageCodes.includes(error.code))
        return usageExitCode;
      return CliError.exitCodeOf(error) ?? failure.exitCode;
    },
    fail: async (error: unknown) => {
      if (failing) return;
      failing = true;
      printCliError(error, failure.stream);
      await failure.report(error).catch((reportError: unknown) => printCliError(reportError, "error"));
      await handOverOutput();
      process.exit(failure.exitCodeOf(error));
    },
  };
  return failure;
};

export const runCommands = async (...commands: CommandCls[]) => {
  const failure = cliFailureOf();
  process.on("unhandledRejection", (error) => void failure.fail(error));
  const __dirname = getDirname(import.meta.url);
  const packageJsonCandidates = [`${path.dirname(Bun.main)}/package.json`, `${__dirname}/../package.json`];
  let cliPackageJson: PackageJson | null = null;
  for (const packageJsonPath of packageJsonCandidates) {
    if (!(await FileSys.fileExists(packageJsonPath))) continue;
    const packageJson = await FileSys.readJson<PackageJson>(packageJsonPath);
    if (packageJson.name === "@akanjs/cli" || packageJson.name === "@akanjs/devkit") {
      cliPackageJson = packageJson;
      break;
    }
  }
  process.env.AKAN_VERSION = cliPackageJson?.version ?? "0.0.1";

  const hasHelpFlag = process.argv.includes("--help") || process.argv.includes("-h");
  if (process.argv.length === 2 || (process.argv.length === 3 && hasHelpFlag)) {
    Logger.rawLog(formatHelp(commands, process.env.AKAN_VERSION));
    process.exit(0);
  }

  program.version(process.env.AKAN_VERSION).description("Akan CLI").configureHelp({
    helpWidth: 100,
  });
  const checkVersion = versionGateOf(cliPackageJson?.version);

  for (const command of commands) {
    const targetMetas = getTargetMetas(command);
    for (const targetMeta of targetMetas) {
      const commandNames = getTargetCommandNames(targetMeta);
      for (const commandName of commandNames) {
        let programCommand = program.command(commandName, {
          hidden: targetMeta.targetOption.devOnly,
        });
        const { failureExitCode: targetFailureExitCode, usageExitCode: targetUsageExitCode } = targetMeta.targetOption;
        const { onFailure } = targetMeta.targetOption;
        const [allArgMetas] = getArgMetas(command, targetMeta.key);
        programCommand.exitOverride((error) => {
          const refused = usageRefusalOf(
            error,
            error.code === "commander.excessArguments" ? excessArgumentHintOf(commandName, allArgMetas) : "",
          );
          failure.usageExitCode = targetUsageExitCode;
          const given = givenOptionsOf(allArgMetas, programCommand.opts());
          failure.report = failureReporterOf(asksJson(allArgMetas, given), onFailure, { usage: true, given });
          throw refused;
        });
        for (const argMeta of allArgMetas) {
          if (argMeta.type === "Option") programCommand = handleOption(programCommand, argMeta);
          else if (argMeta.type === "Argument") programCommand = handleArgument(programCommand, argMeta);
          else {
            const { name, desc } = internalArgTypes[argMeta.type];
            if (name) programCommand = programCommand.argument(`[${name}]`, desc);
          }
        }
        programCommand = programCommand.option(`-v, --verbose [boolean]`, `verbose output`);
        programCommand.helpInformation = () => {
          return formatCommandHelp(command, targetMeta.key);
        };

        programCommand.action(async (...args: unknown[]) => {
          failure.exitCode = targetFailureExitCode ?? 1;
          failure.usageExitCode = targetUsageExitCode;
          if (!targetMeta.targetOption.stdio) Logger.rawLog();
          const cmdArgs = args.slice(0, args.length - 2);
          const opt = args[args.length - 2] as Record<string, unknown>;
          const json = asksJson(allArgMetas, opt);
          failure.stream = json || targetMeta.targetOption.protocol ? "error" : "log";
          failure.report = failureReporterOf(json, onFailure, {
            usage: false,
            given: givenOptionsOf(allArgMetas, opt),
          });
          if (opt.verbose !== undefined) {
            assertTypedValue({ type: "boolean" }, "option '--verbose'", opt.verbose);
            Executor.setVerbose(opt.verbose === "true");
          }
          checkVersion(targetMeta.targetOption, argValuesOf(allArgMetas, cmdArgs, opt));
          const commandArgs = [] as unknown[];
          if (targetMeta.targetOption.runsOnWorkspaceRoot) await enterWorkspaceRoot();
          if (targetMeta.targetOption.needsInstall && WorkspaceVersions.lacks(process.cwd(), "akanjs"))
            throw new CliError(
              "refused",
              `akanjs is not installed in this workspace, and \`akan ${commandName}\` needs it: run \`bun install\`, then the same command again.`,
            );
          const workspace = WorkspaceExecutor.fromRoot();
          const commandContext: CommandContext = { values: {} };
          for (const argMeta of allArgMetas) {
            const rerun = rerunCommandOf(process.argv.slice(2), cmdArgs, argMeta.idx);
            if (argMeta.type === "Option")
              commandArgs[argMeta.idx] = await getOptionValue(argMeta, opt, commandContext);
            else if (argMeta.type === "Argument")
              commandArgs[argMeta.idx] = await getArgumentValue(
                argMeta,
                cmdArgs[argMeta.idx] as string | string[] | undefined,
              );
            else
              commandArgs[argMeta.idx] = await getInternalArgumentValue(
                argMeta as InternalArgMeta,
                cmdArgs[argMeta.idx] as string | string[] | undefined,
                workspace,
                rerun,
                { destructive: targetMeta.targetOption.destructive },
              );
            if (commandArgs[argMeta.idx] instanceof AppExecutor)
              process.env.AKAN_PUBLIC_APP_NAME = (commandArgs[argMeta.idx] as AppExecutor).name;
            //? Only for a single app: with several, every env-derived answer would belong to whichever came last.
            else if (Array.isArray(commandArgs[argMeta.idx])) {
              const apps = commandArgs[argMeta.idx] as AppExecutor[];
              if (apps.length === 1 && apps[0]) process.env.AKAN_PUBLIC_APP_NAME = apps[0].name;
            }
            assignCommandContext(commandContext, argMeta, commandArgs[argMeta.idx]);
          }
          //? Again on the answers: a left-out argument reads as read-only above, then may be answered `apply`.
          checkVersion(targetMeta.targetOption, resolvedValuesOf(allArgMetas, commandArgs));
          const cmd = CommandContainer.get(command);

          try {
            await targetMeta.handler.call(cmd, ...commandArgs);
            if (!targetMeta.targetOption.stdio) Logger.rawLog();
          } catch (e) {
            printCliError(e, failure.stream);
            throw e;
          }
        });
      }
    }
  }
  program.exitOverride((error) => {
    const isLost = error.code === "commander.unknownCommand" && !error.message.includes("Did you mean");
    throw usageRefusalOf(error, isLost ? "`akan --help` lists the commands." : "");
  });
  const [runtime = "", entry = "", commandName = "", ...words] = process.argv;
  const named = program.commands.find((each) => each.name() === commandName);
  const argv = named ? [runtime, entry, commandName, ...spellFlagValues(named, words)] : process.argv;
  // Handled here, not by the handler above: a rejection reaching the entry's top-level await prints Bun's own trace.
  await program.parseAsync(argv).catch(failure.fail);
};
