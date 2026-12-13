import chalk from "chalk";
import { camelToKebabCase } from "../util/camelToKebabCase";
import { type ArgMeta, type EnumChoice, getArgMetas, type InternalArgMeta } from "./argMeta";
import { internalArgTypes } from "./internalArgs";
import { type CommandCls, getTargetMetas } from "./targetMeta";

const formatChoice = (choice: EnumChoice) => (typeof choice === "object" ? choice.label : choice.toString());

const argumentNameOf = (arg: ArgMeta) => `${camelToKebabCase(arg.name)}${arg.argsOption.multiple ? "..." : ""}`;

const positionalOf = (arg: ArgMeta | InternalArgMeta) => {
  if (arg.type === "Option") return null;
  if (arg.type === "Argument") return { name: argumentNameOf(arg), desc: arg.argsOption.desc ?? "" };
  const { name, desc } = internalArgTypes[arg.type];
  return name ? { name, desc } : null;
};

export const usageArgsOf = (argMetas: (ArgMeta | InternalArgMeta)[]) =>
  argMetas.flatMap((arg) => {
    const positional = positionalOf(arg);
    return positional ? [`[${positional.name}]`] : [];
  });

const groupCommands = (commands: CommandCls[]) => {
  const groups = new Map<string, { key: string; args: string[]; desc?: string }[]>();
  for (const command of commands) {
    const group = groups.getOrInsert(command.name.replace("Command", ""), []);
    for (const targetMeta of getTargetMetas(command)) {
      if (targetMeta.targetOption.devOnly) continue;
      const [allArgMetas] = getArgMetas(command, targetMeta.key);
      const args = usageArgsOf(allArgMetas);
      group.push({ key: camelToKebabCase(targetMeta.key), args, desc: targetMeta.targetOption.desc });
    }
  }
  return groups;
};

export const formatHelp = (commands: CommandCls[], version: string) => {
  const lines = [
    "",
    chalk.bold.cyan("  ╔═══════════════════════════════════════════════════╗"),
    chalk.bold.cyan("  ║") +
      chalk.bold.white("              Akan.js Framework CLI            ") +
      chalk.bold.cyan("    ║"),
    chalk.bold.cyan("  ╚═══════════════════════════════════════════════════╝"),
    "",
    chalk.gray(`  Version: ${version}`),
    "",
    chalk.bold.yellow("  USAGE"),
    "",
    chalk.gray("    $ ") + chalk.white("akan") + chalk.gray(" <command> [options]"),
    "",
    chalk.bold.yellow("  COMMANDS"),
    "",
  ];
  for (const [groupName, cmds] of groupCommands(commands)) {
    if (cmds.length === 0) continue;
    lines.push(chalk.bold.magenta(`    ${groupName}`), "");
    for (const cmd of cmds) {
      const cmdPrefix = `      ${chalk.green(cmd.key)}${cmd.args.length > 0 ? chalk.gray(` ${cmd.args.join(" ")}`) : ""}`;
      if (!cmd.desc) lines.push(cmdPrefix);
      else if (cmdPrefix.length + cmd.desc.length + 3 < 70) lines.push(`${cmdPrefix}  ${chalk.gray(cmd.desc)}`);
      else lines.push(cmdPrefix, `        ${chalk.gray(cmd.desc)}`);
    }
    lines.push("");
  }
  lines.push(
    chalk.bold.yellow("  OPTIONS"),
    "",
    `      ${chalk.green("-v, --verbose")}      ${chalk.gray("Enable verbose output")}`,
    `      ${chalk.green("-h, --help")}         ${chalk.gray("Display this help message")}`,
    `      ${chalk.green("-V, --version")}      ${chalk.gray("Output version number")}`,
    "",
    chalk.bold.yellow("  EXAMPLES"),
    "",
    chalk.gray("    # Create a new workspace"),
    chalk.white("    $ akan create-workspace myproject"),
    "",
    chalk.gray("    # Start development server"),
    chalk.white("    $ akan start myapp"),
    "",
    chalk.gray("    # Create a new module"),
    chalk.white("    $ akan create-module userProfile"),
    "",
    chalk.gray("  Documentation: ") + chalk.cyan("https://akanjs.com/docs"),
    chalk.gray("  Report issues: ") + chalk.cyan("https://github.com/akan-team/akanjs/issues"),
    "",
  );
  return lines.join("\n");
};

export const formatCommandHelp = (command: CommandCls, key: string) => {
  const [allArgMetas, optionArgs] = getArgMetas(command, key);
  const kebabKey = camelToKebabCase(key);
  const commandDesc = getTargetMetas(command).find((t) => t.key === key)?.targetOption.desc;
  const args = usageArgsOf(allArgMetas).join(" ");

  const lines = ["", chalk.bold.cyan(`  Command: ${kebabKey}`)];
  if (commandDesc) lines.push(chalk.gray(`  ${commandDesc}`));
  lines.push(
    "",
    chalk.bold.yellow("  USAGE"),
    "",
    chalk.gray("    $ ") + chalk.white(`akan ${kebabKey}`) + (args ? chalk.gray(` ${args}`) : ""),
    "",
  );
  const positionals = allArgMetas.flatMap((arg) => {
    const positional = positionalOf(arg);
    if (!positional) return [];
    const example =
      arg.type === "Argument" && arg.argsOption.example ? chalk.gray(` (e.g., ${String(arg.argsOption.example)})`) : "";
    return [`      ${chalk.green(positional.name)}      ${chalk.gray(positional.desc)}${example}`];
  });
  if (positionals.length > 0) lines.push(chalk.bold.yellow("  ARGUMENTS"), "", ...positionals, "");

  if (optionArgs.length > 0) {
    lines.push(chalk.bold.yellow("  OPTIONS"), "");
    for (const arg of optionArgs) {
      const opt = arg.argsOption;
      const flag = opt.flag ? `-${opt.flag}, ` : "";
      const kebabName = camelToKebabCase(arg.name);
      const negation = opt.type === "boolean" && opt.default === true ? `, --no-${kebabName}` : "";
      const optName = `${flag}--${kebabName}${negation}`;
      const optDesc = opt.desc ?? "";
      const defaultVal = opt.default !== undefined ? chalk.gray(` [default: ${String(opt.default)}]`) : "";
      const repeatable = opt.multiple ? chalk.gray(" (repeatable)") : "";
      const choices = opt.enum
        ? chalk.gray(
            typeof opt.enum === "function" ? " ([dynamic choices])" : ` (${opt.enum.map(formatChoice).join(", ")})`,
          )
        : "";
      lines.push(`      ${chalk.green(optName)}      ${chalk.gray(optDesc)}${defaultVal}${choices}${repeatable}`);
    }
    lines.push("");
  }

  return lines.join("\n");
};
