import { describe, expect, test } from "bun:test";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { type CodeTuiCommandContext, CodeTuiCommands } from "./CodeTuiCommands";

describe("CodeTuiCommands", () => {
  test("the menu opens only while a bare command is being typed", () => {
    expect(CodeTuiCommands.prefixOf("/mo", 3)).toBe("mo");
    expect(CodeTuiCommands.prefixOf("/", 1)).toBe("");
    expect(CodeTuiCommands.prefixOf("/model deepseek/x", 17)).toBeUndefined();
    expect(CodeTuiCommands.prefixOf("add a comment module", 5)).toBeUndefined();
    expect(CodeTuiCommands.prefixOf("/model deepseek/x", 3)).toBe("mo");
  });

  test("a prefix filters, and an unknown one offers nothing rather than everything", () => {
    expect(CodeTuiCommands.matches("co").map((entry) => entry.name)).toEqual(["compact"]);
    expect(CodeTuiCommands.matches("")).toHaveLength(CodeTuiCommands.all.length);
    expect(CodeTuiCommands.matches("zzz")).toEqual([]);
  });

  test("help is generated from the same list, so it cannot go stale", () => {
    const help = CodeTuiCommands.help();
    for (const command of CodeTuiCommands.all) expect(help).toContain(`/${command.name}`);
  });

  test("a line runs the entry it names, an alias included, with the rest as its argument", () => {
    const opened: string[] = [];
    const said: string[] = [];
    let quit = 0;
    let named = "";
    const ctx = {
      agent: { setName: (name: string) => (named = name) },
      overlay: { open: (title: string) => opened.push(title) },
      say: (text: string) => said.push(text),
      quit: () => quit++,
    } as unknown as CodeTuiCommandContext;
    CodeTuiCommands.run("/name  fix the login page ", ctx);
    CodeTuiCommands.run("/exit", ctx);
    CodeTuiCommands.run("/quit", ctx);
    CodeTuiCommands.run("/name", ctx);
    CodeTuiCommands.run("/nope", ctx);
    expect(named).toBe("fix the login page");
    expect(said).toEqual(["session named fix the login page"]);
    expect(quit).toBe(2);
    expect(opened).toEqual(["name", "unknown command"]);
  });

  test("no two entries answer to the same name", () => {
    const names = CodeTuiCommands.all.flatMap((command) => [command.name, ...(command.aliases ?? [])]);
    expect(new Set(names).size).toBe(names.length);
  });

  test("every slash command the host offers is in the manual", async () => {
    const manual = await Bun.file(path.join(akanCodePaths.builtinSkillsDir() ?? "", "akan-code", "SKILL.md")).text();
    expect(
      [...CodeTuiCommands.all].filter((command) => !manual.includes(`/${command.name}`)).map((c) => c.name),
    ).toEqual([]);
  });
});
