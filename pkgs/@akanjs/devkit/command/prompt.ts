import type {
  checkbox as inquirerCheckbox,
  confirm as inquirerConfirm,
  input as inquirerInput,
  select as inquirerSelect,
} from "@inquirer/prompts";
import { CliError, type CliErrorCode } from "../util/cliError";

// Loaded on the first prompt: a static import keeps @inquirer/prompts (~24MB) resident for a whole `akan start`.
// The types come through `import type`, which leaves no runtime edge (entryModuleGraph.test.ts asserts that).
const prompts = async () => await import("@inquirer/prompts");
export const select = ((config, context) => prompts().then((m) => m.select(config, context))) as typeof inquirerSelect;
export const confirm = ((config, context) =>
  prompts().then((m) => m.confirm(config, context))) as typeof inquirerConfirm;
export const input = ((config, context) => prompts().then((m) => m.input(config, context))) as typeof inquirerInput;
export const checkbox = ((config, context) =>
  prompts().then((m) => m.checkbox(config, context))) as typeof inquirerCheckbox;

// On a piped stdin a prompt takes the pipe as its answer and echoes it: a piped secret printed as the secret's name.
export const assertPromptable = (problem: string, refusal: Refusal = {}) => {
  if (process.stdin.isTTY) return;
  throw refusalOf(problem, "stdin is not a terminal to prompt on", refusal);
};

export interface Refusal {
  choices?: readonly unknown[];
  remedy?: string;
  code?: CliErrorCode;
}

export const refusalOf = (
  problem: string,
  reason: string,
  { choices = [], remedy = "pass it on the command line", code = "usage" }: Refusal,
) =>
  new CliError(
    code,
    `${problem}: ${reason}, so ${remedy}${choices.length ? ` (choices: ${choices.join(", ")})` : ""}.`,
  );

export type RerunOf = (target: string) => string;

export const rerunRemedyOf = (rerun: RerunOf | undefined, placeholder: string) =>
  rerun ? { remedy: `rerun it as \`${rerun(placeholder)}\`` } : {};
