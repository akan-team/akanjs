import { describe, expect, test } from "bun:test";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { CodeAgent } from "../agent/CodeAgent";
import type { CodeTranscript } from "../wire";
import { CodeTuiCommandRunner } from "./CodeTuiCommandRunner";
import { type CodeTuiCommandContext, CodeTuiCommands } from "./CodeTuiCommands";
import type { CodeTuiOverlay } from "./CodeTuiOverlay";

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

  test("queue, plan and abort reach the prompt and the agent through the context", () => {
    const sent: { text: string; deliverAs?: string }[] = [];
    const planModes: boolean[] = [];
    const aborts: { all?: boolean }[] = [];
    const ctx = {
      agent: {
        setPlanMode: (active: boolean) => {
          planModes.push(active);
          return active ? ".akan/code/plans/plan.md" : undefined;
        },
        abort: async (options: { all?: boolean }) => void aborts.push(options),
      },
      overlay: { open: () => undefined },
      say: () => undefined,
      send: (text: string, deliverAs?: string) => sent.push({ text, deliverAs }),
    } as unknown as CodeTuiCommandContext;
    CodeTuiCommands.run("/queue run the tests", ctx);
    CodeTuiCommands.run("/plan add a login page", ctx);
    CodeTuiCommands.run("/plan off", ctx);
    CodeTuiCommands.run("/abort all", ctx);
    expect(sent[0]).toEqual({ text: "run the tests", deliverAs: "followUp" });
    expect(sent[1]?.text).toContain(".akan/code/plans/plan.md");
    expect(sent[1]?.text).toEndWith("Goal: add a login page");
    expect(planModes).toEqual([true, false]);
    expect(aborts).toEqual([{ all: true }]);
  });

  test("/peers and /msg without a text list the sessions running here", () => {
    const opened: string[] = [];
    let peers = [
      { id: "11111111-2222", name: "store-work", cwd: "/repo/one" },
      { id: "33333333-4444", name: "ui", cwd: "/repo/two" },
    ];
    const agent = { peers: () => peers } as unknown as CodeAgent;
    const overlay = { open: (title: string, body: string) => opened.push(`${title}: ${body}`) };
    const runner = new CodeTuiCommandRunner(agent, {} as CodeTranscript, overlay as unknown as CodeTuiOverlay, {
      say: () => undefined,
      note: () => undefined,
      fail: () => undefined,
      leave: () => undefined,
      openBrowser: () => undefined,
    });
    const ctx = { agent, overlay, runner } as unknown as CodeTuiCommandContext;
    CodeTuiCommands.run("/peers", ctx);
    CodeTuiCommands.run("/msg store-work", ctx);
    peers = [];
    CodeTuiCommands.run("/peers", ctx);
    const list =
      "store-work  11111111  /repo/one\nui          33333333  /repo/two\n\n/msg <peer> <text> hands one of them a message.";
    expect(opened).toEqual([
      `peers: ${list}`,
      `msg: Usage: /msg <peer> <text>\n\n${list}`,
      "peers: No other akan code session is running in this workspace.",
    ]);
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
