import { camelToKebabCase } from "../util/camelToKebabCase";
import type { ArgMeta, InternalArgMeta } from "./argMeta";
import type { DependencyCls } from "./dependencyBuilder";

export const COMMAND_META: unique symbol = Symbol("akan.command.meta");

export interface TargetMeta {
  key: string;
  targetOption: TargetOption;
  args: (ArgMeta | InternalArgMeta)[];
  handler: (this: unknown, ...args: unknown[]) => unknown | Promise<unknown>;
}

export interface CommandStatics {
  [COMMAND_META]: Map<string, TargetMeta>;
}

export type CommandCls<Instance = unknown, Key extends string = string> = DependencyCls<Instance, Key> & CommandStatics;

export const getTargetMetas = (command: CommandCls): TargetMeta[] => {
  const targetMetaMap = command[COMMAND_META];
  if (!targetMetaMap) throw new Error(`TargetMeta is not defined for ${command.name}`);
  return [...targetMetaMap.values()];
};

/** Shared with the command-manifest generator, so a lazily loaded CLI maps argv[2] to the module runCommands would. */
export const getTargetCommandNames = (targetMeta: TargetMeta): string[] => {
  const kebabKey = camelToKebabCase(targetMeta.key);
  if (targetMeta.targetOption.short !== true) return [kebabKey];
  return [
    kebabKey,
    kebabKey
      .split("-")
      .map((s) => s.slice(0, 1))
      .join(""),
  ];
};

export interface TargetOption {
  short?: string | true;
  devOnly?: boolean;
  desc?: string;
  runsOnWorkspaceRoot?: boolean;
  stdio?: boolean;
  /** Its stdout carries only what a program reads, so a failure is printed to stderr. */
  protocol?: boolean;
  failureExitCode?: number;
  /** The exit of a `usage` or `unknownTarget` failure, for a command whose 2 already answers something else. */
  usageExitCode?: number;
  /** It deletes files in its app, lib, pkg or module, so one left out or unknown is refused, never picked or asked. */
  destructive?: boolean;
  /** Writes nothing akanjs's version shapes, so another major.minor CLI only warns; left out, it is refused. */
  readOnly?: boolean | ((values: { [name: string]: unknown }) => boolean);
  /** Runs the workspace's code or reads it as the framework does, so it is refused where akanjs is not installed. */
  needsInstall?: boolean;
  /** Runs after the CLI printed a failure and before it exits, so what it writes ends the output. */
  onFailure?: (error: unknown, failure: TargetFailure) => void | Promise<void>;
}

export interface TargetFailure {
  /** commander refused a flag or argument before the command ran, and printed why. */
  usage: boolean;
  /** The options given on the command line as the command would receive them, without defaults or prompts. */
  given: { [name: string]: unknown };
}
