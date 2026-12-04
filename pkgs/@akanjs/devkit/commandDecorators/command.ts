import path from "node:path";
import type {
  checkbox as inquirerCheckbox,
  confirm as inquirerConfirm,
  input as inquirerInput,
  select as inquirerSelect,
} from "@inquirer/prompts";
import { Logger } from "akanjs/common";
import chalk from "chalk";
import { type Command, type CommanderError, program } from "commander";
import {
  AppExecutor,
  Executor,
  LibExecutor,
  ModuleExecutor,
  PkgExecutor,
  type SysExecutor,
  WorkspaceExecutor,
} from "../executors";
import { ErrorReport } from "../util/errorReport";
// Never the root barrel: it drags ink, ssh2 and the cloud stack into every command process.
import { FileSys, getDirname } from "../util/fileSys";
import { AppSelectionMemory } from "../workspace/appSelectionMemory";
import type { PackageJson } from "../workspace/types";
import {
  type ArgMeta,
  type CommandContext,
  type EnumChoice,
  type EnumChoices,
  getArgMetas,
  type InternalArgMeta,
} from "./argMeta";
import { camelToKebabCase } from "./camelToKebabCase";
import { CliError, type CliErrorCode } from "./cliError";
import { CommandContainer } from "./dependencyBuilder";
import { formatCommandHelp, formatHelp, usageArgsOf } from "./helpFormatter";
import {
  type CommandCls,
  getTargetCommandNames,
  getTargetMetas,
  type TargetFailure,
  type TargetOption,
} from "./targetMeta";
import { WorkspaceVersionCheck } from "./workspaceVersionCheck";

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

const handleOption = (programCommand: Command, argMeta: ArgMeta) => {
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
    programCommand.option(flags, description, (value: string, previous: string[] = []) => [...previous, value]);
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

const givenOptionsOf = (argMetas: (ArgMeta | InternalArgMeta)[], opt: Record<string, unknown>) => {
  const given: TargetFailure["given"] = {};
  for (const argMeta of argMetas) {
    if (argMeta.type !== "Option" || opt[argMeta.name] === undefined) continue;
    const type = argMeta.argsOption.type ?? "string";
    const value = opt[argMeta.name] as string | boolean | string[];
    given[argMeta.name] = Array.isArray(value)
      ? value.map((each) => convertArgValue(each, type))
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

// Loaded on the first prompt: a static import keeps @inquirer/prompts (~24MB) resident for a whole `akan start`.
// The types come through `import type`, which leaves no runtime edge (entryModuleGraph.test.ts asserts that).
const prompts = async () => await import("@inquirer/prompts");
const select = ((config, context) => prompts().then((m) => m.select(config, context))) as typeof inquirerSelect;
const confirm = ((config, context) => prompts().then((m) => m.confirm(config, context))) as typeof inquirerConfirm;
const input = ((config, context) => prompts().then((m) => m.input(config, context))) as typeof inquirerInput;
const checkbox = ((config, context) => prompts().then((m) => m.checkbox(config, context))) as typeof inquirerCheckbox;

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

// On a piped stdin a prompt takes the pipe as its answer and echoes it: a piped secret printed as the secret's name.
export const assertPromptable = (problem: string, refusal: Refusal = {}) => {
  if (process.stdin.isTTY) return;
  throw refusalOf(problem, "stdin is not a terminal to prompt on", refusal);
};

interface Refusal {
  choices?: readonly unknown[];
  remedy?: string;
  code?: CliErrorCode;
}

const refusalOf = (
  problem: string,
  reason: string,
  { choices = [], remedy = "pass it on the command line", code = "usage" }: Refusal,
) =>
  new CliError(
    code,
    `${problem}: ${reason}, so ${remedy}${choices.length ? ` (choices: ${choices.join(", ")})` : ""}.`,
  );

const inputMessageOf = ({ name, argsOption: { desc, example, ask } }: ArgMeta) =>
  ask ? `${ask}: ` : desc ? `${desc}: ` : `Enter the ${name} value${example ? ` (example: ${example})` : ""}: `;

export const getOptionValue = async (argMeta: ArgMeta, opt: Record<string, unknown>, context: CommandContext) => {
  const {
    name,
    argsOption: { enum: enumChoices, default: defaultValue, type, desc, nullable, ask, multiple },
  } = argMeta;
  if (multiple) {
    const values = (opt[argMeta.name] as string[] | undefined) ?? [];
    for (const value of values) assertEnumChoice(argMeta, value);
    return values.map((value) => convertArgValue(value, type ?? "string"));
  }
  if (opt[argMeta.name] !== undefined) {
    assertEnumChoice(argMeta, opt[argMeta.name]);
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
    for (const each of values) assertEnumChoice(argMeta, each);
    return values.map((each) => convertArgValue(each, type ?? "string"));
  }
  const given = Array.isArray(value) ? value[0] : value;
  if (given !== undefined) {
    assertEnumChoice(argMeta, given);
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
  WorkspaceExecutor.defaultCloneToLocalEnv(process.cwd());
};

export type RerunOf = (target: string) => string;

const shellWordOf = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

//? Commander fills operands left to right, so every operand before an empty slot was given.
export const rerunCommandOf =
  (argv: readonly string[], operands: readonly unknown[], slot: number): RerunOf =>
  (target) => {
    const [commandName = "", ...words] = argv;
    let at = 0;
    for (const operand of operands.slice(0, slot)) if (typeof operand === "string") at = words.indexOf(operand, at) + 1;
    const given = operands[slot];
    const givenAt = typeof given === "string" ? words.indexOf(given, at) : -1;
    const rerun = words.map(shellWordOf);
    if (givenAt >= 0) rerun.splice(givenAt, 1, target);
    else rerun.splice(at, 0, target);
    return ["akan", commandName, ...rerun].join(" ");
  };

const rerunRemedyOf = (rerun: RerunOf | undefined, placeholder: string) =>
  rerun ? { remedy: `rerun it as \`${rerun(placeholder)}\`` } : {};

const operandListOf = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .flatMap((entry) => entry.split(","))
    .map((entry) => entry.trim())
    .filter(Boolean);

// Kept out of getInternalArgumentValue: Apps is the only internal arg whose positional is variadic (an array).
export const getAppsArgumentValue = async (
  value: string | string[] | undefined,
  workspace: WorkspaceExecutor,
  rerun?: RerunOf,
): Promise<AppExecutor[]> => {
  const appNames = await workspace.getApps();
  if (appNames.length === 0) throw new Error("No apps found in this workspace (apps/<appName>/akan.config.ts)");
  const requested = operandListOf(value);
  if (requested.includes("all")) return appNames.map((name) => AppExecutor.from(workspace, name));
  if (requested.length) {
    const unknown = requested.filter((name) => !appNames.includes(name));
    if (unknown.length)
      throw new CliError(
        "unknownTarget",
        `Unknown app${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Available: ${appNames.join(", ")}, all`,
      );
    return [...new Set(requested)].map((name) => AppExecutor.from(workspace, name));
  }
  if (appNames.length === 1 && appNames[0]) return [AppExecutor.from(workspace, appNames[0])];
  assertPromptable("Missing apps", { choices: [...appNames, "all"], ...rerunRemedyOf(rerun, "<apps...>") });
  const remembered = new Set(await AppSelectionMemory.read(workspace.workspaceRoot));
  const picked = await checkbox<string>({
    message: "Select the apps to run (space to toggle, enter to confirm)",
    choices: appNames.map((name) => ({ name, value: name, checked: remembered.has(name) })),
    // Enter with nothing ticked is a mis-keypress far more often than an intent to run nothing.
    required: true,
  });
  await AppSelectionMemory.write(workspace.workspaceRoot, picked);
  return picked.map((name) => AppExecutor.from(workspace, name));
};

export const getInternalArgumentValue = async (
  argMeta: InternalArgMeta,
  value: string | undefined,
  workspace: WorkspaceExecutor,
  rerun?: RerunOf,
  { destructive = false }: { destructive?: boolean } = {},
) => {
  if (argMeta.type === "Workspace") return workspace;
  const sysType = argMeta.type.toLowerCase();
  const [appNames, libNames, pkgNames] = await workspace.getExecs();
  const problemOf = (kind: string) => (value ? `Unknown ${kind} '${value}'` : `Missing ${kind}`);
  //? Refused in a terminal too: a select deletes on a stray Enter, its cursor resting on the first choice.
  const assertAskable = (kind: string, choices: readonly unknown[], placeholder: string) => {
    const refusal: Refusal = { choices, code: value ? "unknownTarget" : "usage", ...rerunRemedyOf(rerun, placeholder) };
    if (destructive) throw refusalOf(problemOf(kind), "this command deletes files and never picks its target", refusal);
    assertPromptable(problemOf(kind), refusal);
  };
  const takeOnly = <Target>(kind: string, names: readonly string[], take: (name: string) => Target) => {
    const [only] = names;
    if (value || destructive || process.stdin.isTTY || names.length !== 1 || !only) return null;
    const how = rerun ? `: ${rerun(only)}` : "";
    Logger.rawLog(
      `No ${kind} named, so this runs on '${only}', the only one in this workspace${how}`,
      undefined,
      "error",
    );
    return take(only);
  };
  if (sysType === "sys" || sysType === "exec") {
    const pkgChoices = sysType === "exec" ? pkgNames : [];
    const execOf = (name: string) => {
      if (appNames.includes(name)) return AppExecutor.from(workspace, name);
      if (libNames.includes(name)) return LibExecutor.from(workspace, name);
      if (pkgChoices.includes(name)) return PkgExecutor.from(workspace, name);
      return null;
    };
    const found = value ? execOf(value) : null;
    if (found) return found;
    if (!value && !destructive && argMeta.option?.onlyApp && appNames.length === 1 && appNames[0])
      return AppExecutor.from(workspace, appNames[0]);
    const [kind, placeholder] =
      sysType === "exec" ? ["app, lib or pkg", "<app-lib-or-pkg>"] : ["app or lib", "<app-or-lib>"];
    const choices = [...appNames, ...libNames, ...pkgChoices];
    const only = takeOnly(kind, choices, execOf);
    if (only) return only;
    assertAskable(kind, choices, placeholder);
    const name = await select<string>({
      message: sysType === "exec" ? `Select the App or Lib or Pkg name` : `Select the App or Lib name`,
      choices,
    });
    const picked = execOf(name);
    if (!picked) throw new CliError("unknownTarget", `Invalid system name: ${name}`);
    return picked;
  } else if (sysType === "app") {
    if (value && appNames.includes(value)) return AppExecutor.from(workspace, value);
    if (!value && !destructive && appNames.length === 1 && appNames[0]) return AppExecutor.from(workspace, appNames[0]);
    assertAskable("app", appNames, "<app>");
    const appName = await select<string>({ message: `Select the ${sysType} name`, choices: appNames });
    return AppExecutor.from(workspace, appName);
  } else if (sysType === "lib") {
    if (value && libNames.includes(value)) return LibExecutor.from(workspace, value);
    const only = takeOnly("lib", libNames, (name) => LibExecutor.from(workspace, name));
    if (only) return only;
    assertAskable("lib", libNames, "<lib>");
    const libName = await select<string>({ message: `Select the ${sysType} name`, choices: libNames });
    return LibExecutor.from(workspace, libName);
  } else if (sysType === "pkg") {
    const pkgs = await workspace.getPkgs();
    if (value && pkgs.includes(value)) return PkgExecutor.from(workspace, value);
    const only = takeOnly("pkg", pkgs, (name) => PkgExecutor.from(workspace, name));
    if (only) return only;
    assertAskable("pkg", pkgs, "<pkg>");
    const pkgName = await select<string>({ message: `Select the ${sysType} name`, choices: pkgs });
    return PkgExecutor.from(workspace, pkgName);
  } else if (sysType === "module") {
    const systems = [
      ...appNames.map((name) => AppExecutor.from(workspace, name)),
      ...libNames.map((name) => LibExecutor.from(workspace, name)),
    ];
    const modulesOf = async (sys: SysExecutor) => [
      ...(await sys.getModules()),
      ...(argMeta.option?.services ? await sys.getServiceModules() : []),
    ];
    const listModules = async () =>
      (await Promise.all(systems.map(async (sys) => (await modulesOf(sys)).map((m) => `${sys.name}:${m}`)))).flat();
    if (value) {
      const [sysName, moduleName] = value.split(":");
      if (!sysName || !moduleName) throw new CliError("usage", `Invalid module name: ${value}`);
      const sys = systems.find((each) => each.name === sysName);
      if (!sys) throw new CliError("unknownTarget", `Invalid system name: ${sysName}`);
      if ((await modulesOf(sys)).includes(moduleName)) return ModuleExecutor.from(sys, moduleName);
      throw refusalOf(problemOf("module"), `${sysName} has no such module`, {
        code: "unknownTarget",
        choices: await listModules(),
        ...rerunRemedyOf(rerun, "<sys:module>"),
      });
    }
    const choices = process.stdin.isTTY && !destructive ? [] : await listModules();
    const only = takeOnly("module", choices, (label) => {
      const [sysName, moduleName = ""] = label.split(":");
      const sys = systems.find((each) => each.name === sysName);
      return sys ? ModuleExecutor.from(sys, moduleName) : null;
    });
    if (only) return only;
    assertAskable("module", choices, "<sys:module>");
    const { type, name } = await select<{ type: "app" | "lib"; name: string }>({
      message: `select the App or Lib name`,
      choices: [
        ...appNames.map((name) => ({ name, value: { type: "app" as const, name } })),
        ...libNames.map((name) => ({ name, value: { type: "lib" as const, name } })),
      ],
    });
    const executor = type === "app" ? AppExecutor.from(workspace, name) : LibExecutor.from(workspace, name);
    const modules = await modulesOf(executor);
    const moduleName = await select<string>({
      message: `Select the module name`,
      choices: modules.map((name) => ({ name: `${executor.name}:${name}`, value: name })),
    });
    return ModuleExecutor.from(executor, moduleName);
  } else throw new Error(`Invalid system type: ${argMeta.type}`);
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
          else if (argMeta.type === "Workspace") continue;
          else if (argMeta.type === "Module") {
            programCommand = programCommand.argument(
              `[sys-name:module-name]`,
              `${argMeta.type} in this workspace (apps|libs)/<sys-name>/lib/<module-name>`,
            );
          } else if (argMeta.type === "Apps") {
            programCommand = programCommand.argument(
              `[apps...]`,
              `apps in this workspace apps/<appName>, or all (space- or comma-separated; omit to pick interactively)`,
            );
          } else {
            const sysType = argMeta.type.toLowerCase();
            programCommand = programCommand.argument(
              `[${sysType}]`,
              `${sysType} in this workspace ${sysType}s/<${sysType}Name>`,
            );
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
          failure.stream = json ? "error" : "log";
          failure.report = failureReporterOf(json, onFailure, {
            usage: false,
            given: givenOptionsOf(allArgMetas, opt),
          });
          checkVersion(targetMeta.targetOption, argValuesOf(allArgMetas, cmdArgs, opt));
          const commandArgs = [] as unknown[];
          if (targetMeta.targetOption.runsOnWorkspaceRoot) await enterWorkspaceRoot();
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
            else if (argMeta.type === "Apps")
              commandArgs[argMeta.idx] = await getAppsArgumentValue(
                cmdArgs[argMeta.idx] as string | string[] | undefined,
                workspace,
                rerun,
              );
            else
              commandArgs[argMeta.idx] = await getInternalArgumentValue(
                argMeta as InternalArgMeta,
                cmdArgs[argMeta.idx] as string,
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
            if ((opt as { verbose?: boolean }).verbose) Executor.setVerbose(true);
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
    throw usageRefusalOf(error);
  });
  // Handled here, not by the handler above: a rejection reaching the entry's top-level await prints Bun's own trace.
  await program.parseAsync(process.argv).catch(failure.fail);
};
