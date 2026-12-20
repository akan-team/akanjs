import { Logger } from "akanjs/common";
import {
  AppExecutor,
  type Executor,
  LibExecutor,
  ModuleExecutor,
  PkgExecutor,
  type SysExecutor,
  type WorkspaceExecutor,
} from "../executors";
import { CliError } from "../util/cliError";
import { AppSelectionMemory } from "../workspace/appSelectionMemory";
import type { InternalArgMeta, InternalArgType } from "./argMeta";
import { assertPromptable, checkbox, type Refusal, refusalOf, type RerunOf, rerunRemedyOf, select } from "./prompt";

export interface InternalArgInput {
  argMeta: InternalArgMeta;
  value: string | string[] | undefined;
  workspace: WorkspaceExecutor;
  rerun?: RerunOf;
  destructive: boolean;
}

export interface InternalArgSpec {
  name: string | null;
  desc: string;
  resolve: (input: InternalArgInput) => Promise<unknown>;
}

export const operandListOf = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .flatMap((entry) => entry.split(","))
    .map((entry) => entry.trim())
    .filter(Boolean);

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

const pickerOf = ({ value, destructive, rerun }: { value?: string; destructive: boolean; rerun?: RerunOf }) => {
  const problemOf = (kind: string) => (value ? `Unknown ${kind} '${value}'` : `Missing ${kind}`);
  return {
    problemOf,
    //? Refused in a terminal too: a select deletes on a stray Enter, its cursor resting on the first choice.
    assertAskable: (kind: string, choices: readonly unknown[], placeholder: string) => {
      const refusal: Refusal = {
        choices,
        code: value ? "unknownTarget" : "usage",
        ...rerunRemedyOf(rerun, placeholder),
      };
      if (destructive)
        throw refusalOf(problemOf(kind), "this command deletes files and never picks its target", refusal);
      assertPromptable(problemOf(kind), refusal);
    },
    takeOnly: <Target>(kind: string, names: readonly string[], take: (name: string) => Target) => {
      const [only] = names;
      if (value || destructive || process.stdin.isTTY || names.length !== 1 || !only) return null;
      const how = rerun ? `: ${rerun(only)}` : "";
      Logger.rawLog(
        `No ${kind} named, so this runs on '${only}', the only one in this workspace${how}`,
        undefined,
        "error",
      );
      return take(only);
    },
  };
};

const singleValueOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const resolveSysOrExec = async (input: InternalArgInput, withPkgs: boolean): Promise<Executor> => {
  const { workspace, argMeta, destructive } = input;
  const value = singleValueOf(input.value);
  const picker = pickerOf({ ...input, value });
  const [appNames, libNames, pkgNames] = await workspace.getExecs();
  const pkgChoices = withPkgs ? pkgNames : [];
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
  const [kind, placeholder] = withPkgs ? ["app, lib or pkg", "<app-lib-or-pkg>"] : ["app or lib", "<app-or-lib>"];
  const choices = [...appNames, ...libNames, ...pkgChoices];
  const only = picker.takeOnly(kind, choices, execOf);
  if (only) return only;
  picker.assertAskable(kind, choices, placeholder);
  const name = await select<string>({
    message: withPkgs ? `Select the App or Lib or Pkg name` : `Select the App or Lib name`,
    choices,
  });
  const picked = execOf(name);
  if (!picked) throw new CliError("unknownTarget", `Invalid system name: ${name}`);
  return picked;
};

const resolveApp = async (input: InternalArgInput) => {
  const { workspace, destructive } = input;
  const value = singleValueOf(input.value);
  const [appNames] = await workspace.getExecs();
  if (value && appNames.includes(value)) return AppExecutor.from(workspace, value);
  if (!value && !destructive && appNames.length === 1 && appNames[0]) return AppExecutor.from(workspace, appNames[0]);
  pickerOf({ ...input, value }).assertAskable("app", appNames, "<app>");
  const appName = await select<string>({ message: `Select the app name`, choices: appNames });
  return AppExecutor.from(workspace, appName);
};

const resolveNamed =
  <Target>(
    kind: "lib" | "pkg",
    namesOf: (workspace: WorkspaceExecutor) => Promise<string[]>,
    take: (workspace: WorkspaceExecutor, name: string) => Target,
  ) =>
  async (input: InternalArgInput) => {
    const value = singleValueOf(input.value);
    const picker = pickerOf({ ...input, value });
    const names = await namesOf(input.workspace);
    if (value && names.includes(value)) return take(input.workspace, value);
    const only = picker.takeOnly(kind, names, (name) => take(input.workspace, name));
    if (only) return only;
    picker.assertAskable(kind, names, `<${kind}>`);
    return take(input.workspace, await select<string>({ message: `Select the ${kind} name`, choices: names }));
  };

const resolveModule = async (input: InternalArgInput) => {
  const { workspace, argMeta, destructive, rerun } = input;
  const value = singleValueOf(input.value);
  const picker = pickerOf({ ...input, value });
  const [appNames, libNames] = await workspace.getExecs();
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
    throw refusalOf(picker.problemOf("module"), `${sysName} has no such module`, {
      code: "unknownTarget",
      choices: await listModules(),
      ...rerunRemedyOf(rerun, "<sys:module>"),
    });
  }
  const choices = process.stdin.isTTY && !destructive ? [] : await listModules();
  const only = picker.takeOnly("module", choices, (label) => {
    const [sysName, moduleName = ""] = label.split(":");
    const sys = systems.find((each) => each.name === sysName);
    return sys ? ModuleExecutor.from(sys, moduleName) : null;
  });
  if (only) return only;
  picker.assertAskable("module", choices, "<sys:module>");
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
};

export const internalArgTypes = {
  Workspace: { name: null, desc: "", resolve: async ({ workspace }) => workspace },
  App: { name: "app", desc: "App name in this workspace", resolve: resolveApp },
  Apps: {
    name: "apps...",
    desc: "App names, space- or comma-separated, or all. Omit to pick them interactively",
    resolve: async ({ value, workspace, rerun }) => await getAppsArgumentValue(value, workspace, rerun),
  },
  Lib: {
    name: "lib",
    desc: "Lib name in this workspace",
    resolve: resolveNamed(
      "lib",
      async (workspace) => (await workspace.getExecs())[1],
      (workspace, name) => LibExecutor.from(workspace, name),
    ),
  },
  Sys: { name: "sys", desc: "Sys name in this workspace", resolve: (input) => resolveSysOrExec(input, false) },
  Pkg: {
    name: "pkg",
    desc: "Pkg name in this workspace",
    resolve: resolveNamed(
      "pkg",
      async (workspace) => await workspace.getPkgs(),
      (workspace, name) => PkgExecutor.from(workspace, name),
    ),
  },
  Module: {
    name: "sys:module",
    desc: "Module in format: app-name:module-name or lib-name:module-name",
    resolve: resolveModule,
  },
  Exec: { name: "exec", desc: "Exec name in this workspace", resolve: (input) => resolveSysOrExec(input, true) },
} satisfies Record<InternalArgType, InternalArgSpec>;

export const getInternalArgumentValue = async (
  argMeta: InternalArgMeta,
  value: string | string[] | undefined,
  workspace: WorkspaceExecutor,
  rerun?: RerunOf,
  { destructive = false }: { destructive?: boolean } = {},
) => await internalArgTypes[argMeta.type].resolve({ argMeta, value, workspace, rerun, destructive });
