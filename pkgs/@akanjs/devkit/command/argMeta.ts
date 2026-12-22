import type {
  AppExecutor,
  Executor,
  LibExecutor,
  ModuleExecutor,
  PkgExecutor,
  SysExecutor,
  WorkspaceExecutor,
} from "../executors";
import { COMMAND_META, type CommandCls } from "./targetMeta";

export const argTypes = ["Argument", "Option"] as const;
export type ArgType = (typeof argTypes)[number];

export type InternalArgType = "Workspace" | "App" | "Apps" | "Lib" | "Sys" | "Pkg" | "Module" | "Exec";

export type PrimitiveArgType = StringConstructor | NumberConstructor | BooleanConstructor;
export type NormalizedPrimitiveArgType = "string" | "number" | "boolean";

export type CommandContext = {
  values: Record<string, unknown>;
  app?: AppExecutor;
  lib?: LibExecutor;
  sys?: SysExecutor;
  pkg?: PkgExecutor;
  module?: ModuleExecutor;
  exec?: Executor;
};

export type EnumChoice = string | number | { label: string; value: string | number | boolean };
export type EnumChoices = readonly EnumChoice[];
export type DynamicEnum<Context> = (context: Context) => EnumChoices | Promise<EnumChoices>;

export interface ArgsOption<Context = CommandContext> {
  type?: "string" | "number" | "boolean";
  flag?: string;
  desc?: string;
  default?: string | number | boolean;
  nullable?: boolean;
  example?: string | number | boolean;
  enum?: EnumChoices | DynamicEnum<Context>;
  ask?: string;
  multiple?: boolean;
  /** A `multiple` option's values come as `OrderedValue`s, to be merged with another such option's. */
  ordered?: boolean;
}
export interface OrderedValue<T = string> {
  /** Ascends in the order the values were typed, across every `ordered` option of the line. */
  at: number;
  value: T;
}
export interface ArgMeta<Context = CommandContext> {
  name: string;
  argsOption: ArgsOption<Context>;
  key: string;
  idx: number;
  type: ArgType;
}
export interface InternalArgOption {
  nullable?: boolean;
  onlyApp?: boolean;
  services?: boolean;
}
export interface InternalArgMeta {
  key: string;
  idx: number;
  type: InternalArgType;
  option?: InternalArgOption;
}

export const getArgMetas = (
  command: CommandCls,
  key: string,
): [(ArgMeta | InternalArgMeta)[], ArgMeta[], (ArgMeta | InternalArgMeta)[]] => {
  const allArgMetas = [...(command[COMMAND_META]?.get(key)?.args ?? [])];
  const argMetas = allArgMetas.filter((argMeta): argMeta is ArgMeta => argMeta.type === "Option");
  const internalArgMetas = allArgMetas.filter((argMeta) => argMeta.type !== "Option");
  return [allArgMetas, argMetas, internalArgMetas];
};

export interface InternalArgToken<T = unknown, Type extends InternalArgType = InternalArgType> {
  type: Type;
  _value: T;
  option?: InternalArgOption;
}

const createInternalArgToken = <T, Type extends InternalArgType>(type: Type, option?: InternalArgOption) =>
  (option ? { type, option } : { type }) as InternalArgToken<T, Type>;

export const normalizePrimitiveArgType = (type: PrimitiveArgType): NormalizedPrimitiveArgType => {
  if (type === String) return "string";
  if (type === Number) return "number";
  if (type === Boolean) return "boolean";
  throw new Error(`Invalid primitive argument type: ${type}`);
};

export const App = createInternalArgToken<AppExecutor, "App">("App");
export type App = AppExecutor;

/** One or more apps: `akan start a b`, `a,b` or `all`, or a checkbox when none is named. */
export const Apps = createInternalArgToken<AppExecutor[], "Apps">("Apps");
export type Apps = AppExecutor[];

export const Lib = createInternalArgToken<LibExecutor, "Lib">("Lib");
export type Lib = LibExecutor;

export const Sys = createInternalArgToken<SysExecutor, "Sys">("Sys");
export type Sys = SysExecutor;

/** Sys, except that a one-app workspace given no name means its app, as with App. */
export const SysOrOnlyApp = createInternalArgToken<SysExecutor, "Sys">("Sys", { onlyApp: true });

export const Exec = createInternalArgToken<Executor, "Exec">("Exec");
export type Exec = Executor;

export const Pkg = createInternalArgToken<PkgExecutor, "Pkg">("Pkg");
export type Pkg = PkgExecutor;

export const Module = createInternalArgToken<ModuleExecutor, "Module">("Module");
export type Module = ModuleExecutor;

/** Module, or a service module (`lib/_<name>`) named as `<sys>:_<name>`. */
export const ModuleOrService = createInternalArgToken<ModuleExecutor, "Module">("Module", { services: true });

export const Workspace = createInternalArgToken<WorkspaceExecutor, "Workspace">("Workspace");
export type Workspace = WorkspaceExecutor;
