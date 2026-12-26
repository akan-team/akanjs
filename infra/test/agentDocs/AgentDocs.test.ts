import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GrowthNotes } from "../growth/GrowthNotes";
import { AgentDocs } from "./AgentDocs";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const rule = ".claude/rules/akan/page.md";
const long = ".agents/skills/akan-page/references/pageRule.md";

describe("AgentDocs", () => {
  test("lets a branch add 2% or 256 bytes to a document, whatever others added before", () => {
    const base = { [rule]: 5_000, [long]: 50_000 };
    expect(AgentDocs.problems(base, { [rule]: 5_256, [long]: 51_000 })).toEqual([]);
    const after = { [rule]: 5_256, [long]: 51_000 };
    expect(AgentDocs.problems(after, { [rule]: 5_500, [long]: 52_000 })).toEqual([]);
    expect(AgentDocs.problems(base, { [rule]: 5_257, [long]: 40_000 })).toEqual([
      `${rule} grew by 257 bytes to 5257: trim it, or say why on a line of a commit message: \`Grows: ${rule} by 257 bytes: <why>\``,
    ]);
  });

  test("holds a new document and more growth than a commit says to the same", () => {
    expect(AgentDocs.problems({}, { [rule]: 900 })).toHaveLength(1);
    const notes = GrowthNotes.parse(`docs: a rule\n\nGrows: ${rule} by 700 bytes: what a page may load`);
    expect(AgentDocs.problems({}, { [rule]: 900 }, notes)).toEqual([]);
    expect(AgentDocs.problems({}, { [rule]: 957 }, notes)).toHaveLength(1);
  });

  test("bounds a kind as a whole, and asks it only of a branch that adds to it", () => {
    const { ceiling } = AgentDocs.kindOf(rule) ?? { ceiling: 0 };
    const full = { [rule]: ceiling };
    expect(AgentDocs.problems(full, { [rule]: ceiling + 1 })).toEqual([
      `path rules: ${ceiling + 1} bytes in all, past the ceiling of ${ceiling}: trim one, or raise the ceiling in infra/test/agentDocs/AgentDocs.ts`,
    ]);
    const past = { [rule]: ceiling + 100 };
    expect(AgentDocs.problems(past, { ...past, [long]: 200 })).toEqual([]);
  });

  test("measures a commit as it measures the files, a guideline's parts as one", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "agent-docs-"));
    roots.push(root);
    const files = {
      "AGENTS.md":
        "# Guide\n<!-- akan:agent:start -->\n<!-- akan:agent:version 4.0.2 -->\nrules\n<!-- akan:agent:end -->\n",
      [rule]: "r".repeat(10),
      ".agents/skills/akan-page/SKILL.md": "s".repeat(20),
      ".agents/skills/akan-page/references/pageRule-1.md": "a".repeat(30),
      ".agents/skills/akan-page/references/pageRule-2.md": "b".repeat(5),
      "pkgs/akanjs/README.md": "m".repeat(7),
      "pkgs/akanjs/CONTRIBUTING.md": "not for an agent",
    };
    for (const [file, text] of Object.entries(files)) await Bun.write(path.join(root, file), text);
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "--no-gpg-sign", "-m", "docs: all of them");
    const sizes = await AgentDocs.measure(root);
    expect(sizes).toEqual({
      [AgentDocs.block]: 55,
      [rule]: 10,
      ".agents/skills/akan-page/SKILL.md": 20,
      [long]: 35,
      "pkgs/akanjs/README.md": 7,
    });
    expect(await AgentDocs.measureAt(root, "HEAD")).toEqual(sizes);
  });

  test("finds documents of every kind in this repository", async () => {
    const sizes = await AgentDocs.measure(path.resolve(import.meta.dir, "../../.."));
    for (const kind of AgentDocs.kinds) expect(AgentDocs.totalOf(kind, sizes)).toBeGreaterThan(0);
  });
});
