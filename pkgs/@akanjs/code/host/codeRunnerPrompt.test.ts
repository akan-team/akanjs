import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Workspace } from "@akanjs/devkit/command";
import { WorkspaceTrust } from "../agent/WorkspaceTrust";
import { codeAgentPresets } from "../wire";
import { AkanCodeRunner, type CodeRunOptions } from "./AkanCodeRunner";
import { CodeTrustPrompt } from "./CodeTrustPrompt";

let codeHome: string;
let realCodeHome: string | undefined;

beforeAll(() => {
  realCodeHome = process.env.AKAN_CODE_HOME;
  codeHome = mkdtempSync(path.join(tmpdir(), "akan-code-runner-"));
  process.env.AKAN_CODE_HOME = codeHome;
});

afterAll(() => {
  if (realCodeHome === undefined) delete process.env.AKAN_CODE_HOME;
  else process.env.AKAN_CODE_HOME = realCodeHome;
  rmSync(codeHome, { recursive: true, force: true });
});

afterEach(() => {
  delete process.env.AKAN_CODE_CAN_PROMPT;
});

const runOptions = (patch: Partial<CodeRunOptions> = {}): CodeRunOptions => ({
  workspace: { workspaceRoot: "/w" } as unknown as Workspace,
  profile: "local",
  json: false,
  thinking: false,
  ...patch,
});

describe("AkanCodeRunner.canPrompt", () => {
  test("a pod prompts only when a host is on the wire, and the env overrides either way", () => {
    const pod = codeAgentPresets.pod("/w");
    expect(AkanCodeRunner.canPrompt(pod, false)).toBe(false);
    expect(AkanCodeRunner.canPrompt(pod, true)).toBe(true);
    process.env.AKAN_CODE_CAN_PROMPT = "0";
    expect(AkanCodeRunner.canPrompt(pod, true)).toBe(false);
    process.env.AKAN_CODE_CAN_PROMPT = "1";
    expect(AkanCodeRunner.canPrompt(pod, false)).toBe(true);
  });

  test("a one-shot run has nobody to answer, so it never prompts unless the env says to", () => {
    const local = codeAgentPresets.local("/w");
    expect(AkanCodeRunner.canPrompt(local, false, true)).toBe(true);
    expect(AkanCodeRunner.canPrompt(local, false, false)).toBe(false);
    process.env.AKAN_CODE_CAN_PROMPT = "1";
    expect(AkanCodeRunner.canPrompt(local, false, false)).toBe(true);
  });
});

describe("AkanCodeRunner.profileOf", () => {
  test("--subagents turns sub-agents on for a profile without them, and --subagent-budget replaces the ceiling", () => {
    const office = (more: object) =>
      AkanCodeRunner.profileOf(runOptions({ profile: "office", ...more }), { hostAttached: true }).tools.subagent;
    expect(office({})).toBe(false);
    expect(office({ subagents: 3, subagentBudget: 0 })).toEqual({ maxDepth: 1, maxConcurrent: 3, budget: 0 });
    expect(office({ subagentBudget: 5_000 })).toBe(false);
    const local = (more: object) => AkanCodeRunner.profileOf(runOptions(more), { hostAttached: false }).tools.subagent;
    expect(local({ subagentBudget: 0 })).toEqual({ maxDepth: 2, maxConcurrent: 3, budget: 0 });
    expect(local({ subagents: 0 })).toBe(false);
    expect(() => local({ subagents: -1 })).toThrow("--subagents takes a whole number");
  });

  test("the local profile asks before an unlisted host unless told not to", () => {
    expect(AkanCodeRunner.profileOf(runOptions(), { hostAttached: false }).network.askOutside).toContain("github.com");
    const quiet = AkanCodeRunner.profileOf(runOptions({ askNetwork: false }), { hostAttached: false });
    expect(quiet.network.askOutside).toBeUndefined();
  });

  test("the local profile asks before a shell command unless told not to, and no flag makes another profile ask", () => {
    expect(AkanCodeRunner.profileOf(runOptions(), { hostAttached: false }).approval).toBe("commands");
    expect(AkanCodeRunner.profileOf(runOptions({ askCommands: false }), { hostAttached: false }).approval).toBe(
      "never",
    );
    const web = AkanCodeRunner.profileOf(runOptions({ profile: "web", askCommands: false }), { hostAttached: true });
    expect(web.approval).toBe("writes");
  });

  test("--no-ask stops the local profile asking about a shell command and an unlisted host, and changes nothing else", () => {
    const asking = AkanCodeRunner.profileOf(runOptions(), { hostAttached: false });
    const quiet = AkanCodeRunner.profileOf(runOptions({ ask: false }), { hostAttached: false });
    expect(quiet.approval).toBe("never");
    expect(quiet.network.askOutside).toBeUndefined();
    expect({ ...quiet, approval: asking.approval, network: asking.network }).toEqual(asking);
    expect(AkanCodeRunner.profileOf(runOptions({ ask: true }), { hostAttached: false })).toEqual(asking);
  });

  test("--no-ask leaves a profile other than local as it is", () => {
    for (const profile of ["pod", "review", "web"] as const) {
      const plain = AkanCodeRunner.profileOf(runOptions({ profile }), { hostAttached: true });
      expect(AkanCodeRunner.profileOf(runOptions({ profile, ask: false }), { hostAttached: true })).toEqual(plain);
    }
  });

  test("a session started with --no-ask says once that it runs commands and network requests without asking", () => {
    const local = codeAgentPresets.local("/w");
    const lines = AkanCodeRunner.startWarnings(local, true).filter((line) => line.includes("not a sandbox"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith("--no-ask: this session runs shell commands and network requests without asking.");
    expect(AkanCodeRunner.startWarnings(local).join(" ")).not.toContain("--no-ask");
    expect(AkanCodeRunner.startWarnings(codeAgentPresets.pod("/w"), true)).toEqual(
      AkanCodeRunner.startWarnings(codeAgentPresets.pod("/w")),
    );
  });

  test("the local profile warns at start that it is not a sandbox, and a pod does not", () => {
    expect(AkanCodeRunner.startWarnings(codeAgentPresets.local("/w")).join(" ")).toContain("not a sandbox");
    expect(AkanCodeRunner.startWarnings(codeAgentPresets.pod("/w"))).toEqual([]);
  });
});

describe("AkanCodeRunner office options", () => {
  const office = (patch: Partial<CodeRunOptions> = {}) =>
    AkanCodeRunner.profileOf(runOptions({ profile: "office", ...patch }), { hostAttached: true });

  test("the office profile never asks, not even with a host on the wire", () => {
    expect(office().ui.canPrompt).toBe(false);
    process.env.AKAN_CODE_CAN_PROMPT = "1";
    expect(office().ui.canPrompt).toBe(false);
  });

  test("--add-dir resolves against the folder and widens the paths the tools reach", () => {
    expect(office().paths.dirs).toBeUndefined();
    expect(office({ addDir: ["../shared", "/srv/docs"] }).paths.dirs).toEqual([
      path.resolve("/shared"),
      path.resolve("/srv/docs"),
    ]);
  });

  test("--app is refused, since an office folder has no apps to narrow to", () => {
    expect(() => office({ app: "web" })).toThrow("--app narrows a workspace");
  });

  test("the system prompt files are read whole, and an empty one is refused rather than sent", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "akan-code-prompt-"));
    try {
      writeFileSync(path.join(dir, "system.md"), "Be the trial agent.\n");
      writeFileSync(path.join(dir, "extra.md"), "Answer in Korean.\n");
      writeFileSync(path.join(dir, "empty.md"), "\n");
      const read = (patch: Partial<CodeRunOptions>) => AkanCodeRunner.systemPromptOf(runOptions(patch));
      expect(read({})).toBeUndefined();
      expect(read({ systemPromptFile: path.join(dir, "system.md") })).toEqual({ replace: "Be the trial agent." });
      expect(read({ appendSystemPromptFile: path.join(dir, "extra.md") })).toEqual({ append: "Answer in Korean." });
      expect(() => read({ systemPromptFile: path.join(dir, "empty.md") })).toThrow("is empty");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the sub-agent model and instruction file are read once, for every sub-agent, and neither is needed", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "akan-code-prompt-"));
    try {
      writeFileSync(path.join(dir, "child.md"), "Report in Korean.\n");
      const read = (patch: Partial<CodeRunOptions>) => AkanCodeRunner.subagentDefaultsOf(runOptions(patch));
      expect(read({})).toBeUndefined();
      expect(read({ subagentModel: "anthropic/claude-x" })).toEqual({
        model: { provider: "anthropic", id: "claude-x" },
      });
      expect(read({ appendSubagentSystemPromptFile: path.join(dir, "child.md") })).toEqual({
        appendPrompt: "Report in Korean.",
      });
      expect(() => read({ subagentModel: "claude-x" })).toThrow('Model must be "<provider>/<id>"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("AkanCodeRunner.trust", () => {
  const repo = () => {
    const root = mkdtempSync(path.join(tmpdir(), "akan-code-trust-"));
    mkdirSync(path.join(root, ".akan", "code"), { recursive: true });
    writeFileSync(
      path.join(root, ".akan", "code", "mcp.json"),
      JSON.stringify({ mcpServers: { tool: { command: "node", args: ["x.js"] } } }),
    );
    return root;
  };

  const terminal = (answer: string | null) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = "";
    output.on("data", (chunk: Buffer) => {
      shown += chunk.toString();
    });
    if (answer === null) input.end();
    else input.write(answer);
    return { streams: { input, output }, shown: () => shown };
  };

  test("a yes at the terminal is remembered until the content changes", async () => {
    const root = repo();
    try {
      const { streams, shown } = terminal("y\n");
      expect(
        await AkanCodeRunner.trust(root, codeAgentPresets.local(root), { trustWorkspace: false, streams }),
      ).toEqual([]);
      expect(shown()).toContain("tool: node x.js");
      expect(WorkspaceTrust.pending(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a no, a closed input or no terminal at all leaves them unstarted and says how to start them", async () => {
    const root = repo();
    try {
      const profile = codeAgentPresets.local(root);
      for (const answer of ["n\n", "\n", null]) {
        const { streams } = terminal(answer);
        expect(await AkanCodeRunner.trust(root, profile, { trustWorkspace: false, streams })).toEqual([
          CodeTrustPrompt.skipped(WorkspaceTrust.pending(root)),
        ]);
      }
      const [warning] = await AkanCodeRunner.trust(root, profile, { trustWorkspace: false });
      expect(warning).toContain("--trust-workspace");
      expect(WorkspaceTrust.isTrusted(root, "mcp")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--trust-workspace starts them for this run without writing anything down", async () => {
    const root = repo();
    try {
      expect(await AkanCodeRunner.trust(root, codeAgentPresets.local(root), { trustWorkspace: true })).toEqual([]);
      expect(WorkspaceTrust.isTrusted(root, "mcp")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a profile with MCP off is not asked about servers it would never start", async () => {
    const root = repo();
    try {
      expect(await AkanCodeRunner.trust(root, codeAgentPresets.pod(root), { trustWorkspace: false })).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
