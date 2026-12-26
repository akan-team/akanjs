import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { CodeAgentProfile } from "../wire";
import type { CodeAgentOptions } from "./CodeAgent";
import { CodeAgentGate } from "./CodeAgentGate";
import { scriptedAgents } from "./codeAgentScript.fixture";
import { CodeAgentSuspended } from "./CodeAgentSuspended";
import { toolCallDigest } from "./toolCallDigest";

const { calls, makeTempRoot, open, profileOf } = scriptedAgents("akan-code-permit-");
const note = { path: "note.txt", content: "hi\n" };
const write = (args: object = note) => ({ name: "write", args });

const openSession = async (
  root: string,
  options: Partial<CodeAgentOptions> = {},
  paths?: CodeAgentProfile["paths"],
) => {
  const profile = profileOf("web", root, ["write"]);
  const { agent, all } = await open(root, paths ? { ...profile, paths } : profile, options);
  const file = () => CodeAgentSuspended.fileOf(akanCodePaths.sessionsDir(root), agent.sessionId) ?? "";
  const asked = () => all("approval").map(({ request }) => request);
  const outcomes = () => all("tool_end").map(({ outcome }) => outcome);
  const parkNote = async () => {
    calls.push(write());
    await agent.prompt("go");
    await agent.waitForIdle();
    return asked().at(-1)?.approvalId ?? "";
  };
  const answer = async (approvalId: string, approved: boolean) => {
    await agent.approve(approvalId, approved);
    await agent.waitForIdle();
  };
  //? A turn no person asked for, so what an approval left stands in it.
  const unprompted = async (...next: ReturnType<typeof write>[]) => {
    calls.push(...next);
    await agent.steer("go on");
    await agent.waitForIdle();
  };
  return { agent, all, file, asked, outcomes, parkNote, answer, unprompted };
};
const noteIn = (root: string) => {
  const file = path.join(root, "note.txt");
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
};

describe("an approval in a session that suspends", () => {
  test("lets the call it was asked about run, however its input is ordered, and asks before a second run", async () => {
    const root = await makeTempRoot();
    const { agent, all, file, asked, outcomes, parkNote, answer } = await openSession(root);
    try {
      const approvalId = await parkNote();
      expect(noteIn(root)).toBeUndefined();
      expect(all("tool_end")[0]?.output).toStartWith("This waits for the user's approval.");
      calls.push(write({ content: "hi\n", path: "note.txt" }), write());
      await answer(approvalId, true);

      expect(noteIn(root)).toBe("hi\n");
      expect(outcomes()).toEqual(["blocked", "ok", "blocked"]);
      expect(asked()).toHaveLength(2);
      expect(all("message").findLast(({ role }) => role === "user")?.text).toContain("write note.txt");
      expect(new CodeAgentSuspended(file()).approvals).toEqual(asked().slice(1));
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("asks again when the input is another one, though the card reads the same", async () => {
    const root = await makeTempRoot();
    const { agent, asked, outcomes, parkNote, answer } = await openSession(root);
    try {
      const approvalId = await parkNote();
      calls.push(write({ ...note, content: "bye\n" }));
      await answer(approvalId, true);
      expect(outcomes()).toEqual(["blocked", "blocked"]);
      expect(asked()[1]?.summary).toBe(asked()[0]?.summary ?? "");
      expect(noteIn(root)).toBeUndefined();
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("lets two parked calls run once each when both are approved", async () => {
    const root = await makeTempRoot();
    const { agent, asked, outcomes, answer } = await openSession(root);
    try {
      const other = write({ path: "other.txt", content: "there\n" });
      calls.push(write(), other);
      await agent.prompt("go");
      await agent.waitForIdle();
      const [first, second] = asked();
      await answer(first?.approvalId ?? "", true);
      calls.push(other, write());
      await answer(second?.approvalId ?? "", true);
      expect(outcomes()).toEqual(["blocked", "blocked", "ok", "ok"]);
      expect(noteIn(root)).toBe("hi\n");
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("leaves nothing when it was a refusal", async () => {
    const root = await makeTempRoot();
    const { agent, file, outcomes, parkNote, answer, unprompted } = await openSession(root);
    try {
      await answer(await parkNote(), false);
      expect(existsSync(file())).toBe(false);
      await unprompted(write());
      expect(outcomes()).toEqual(["blocked", "blocked"]);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("holds until its call is made, and a stop, a prompt of the person or a new session ends it", async () => {
    const root = await makeTempRoot();
    const { agent, file, outcomes, parkNote, answer, unprompted } = await openSession(root);
    const after = async (between: () => Promise<unknown>) => {
      await answer(await parkNote(), true);
      expect(existsSync(file())).toBe(true);
      await between();
      expect(existsSync(file())).toBe(false);
      await unprompted(write());
      return outcomes().at(-1);
    };
    try {
      await answer(await parkNote(), true);
      await unprompted(write());
      expect(outcomes()).toEqual(["blocked", "ok"]);
      expect(existsSync(file())).toBe(false);

      expect(await after(async () => await agent.abort())).toBe("blocked");
      expect(
        await after(async () => {
          await agent.prompt("Something else first.");
          await agent.waitForIdle();
        }),
      ).toBe("blocked");
      const left = file();
      expect(await after(async () => await agent.newSession())).toBe("blocked");
      expect(existsSync(left)).toBe(false);
    } finally {
      agent.dispose();
    }
  }, 30_000);

  test("a stop leaves what is still parked to be answered", async () => {
    const root = await makeTempRoot();
    const { agent, outcomes, parkNote, answer } = await openSession(root);
    try {
      const approvalId = await parkNote();
      await agent.abort();
      calls.push(write());
      await answer(approvalId, true);
      expect(outcomes()).toEqual(["blocked", "ok"]);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("is no use to another session of the same folder", async () => {
    const root = await makeTempRoot();
    const one = await openSession(root);
    const two = await openSession(root);
    try {
      await one.answer(await one.parkNote(), true);
      await two.unprompted(write());
      expect(two.outcomes()).toEqual(["blocked"]);
      expect(noteIn(root)).toBeUndefined();
      await one.unprompted(write());
      expect(one.outcomes()).toEqual(["blocked", "ok"]);
    } finally {
      one.agent.dispose();
      two.agent.dispose();
    }
  }, 20_000);

  test("reaches the worker that resumes: one that is asked there, and one that was given before it", async () => {
    const root = await makeTempRoot();
    const parked = await openSession(root);
    const approvalId = await parked.parkNote();
    const resume = parked.agent.sessionId;
    parked.agent.dispose();

    const asked = await openSession(root, { resume });
    calls.push(write());
    await asked.answer(approvalId, true);
    expect(asked.outcomes()).toEqual(["ok"]);
    await asked.answer(await asked.parkNote(), true);
    asked.agent.dispose();

    writeFileSync(path.join(root, "note.txt"), "");
    const given = await openSession(root, { resume });
    try {
      await given.unprompted(write(), write());
      expect(given.outcomes()).toEqual(["ok", "blocked"]);
      expect(noteIn(root)).toBe("hi\n");
    } finally {
      given.agent.dispose();
    }
  }, 30_000);

  test("does not lift what the gate blocks by then", async () => {
    const root = await makeTempRoot();
    const { agent, parkNote, answer } = await openSession(root);
    await answer(await parkNote(), true);
    const resume = agent.sessionId;
    agent.dispose();

    const denied = await openSession(root, { resume }, { root, deny: ["**/note.txt"] });
    try {
      await denied.unprompted(write());
      expect(denied.all("tool_end")).toMatchObject([
        { outcome: "blocked", output: expect.stringContaining("deny list") },
      ]);
      expect(denied.asked()).toEqual([]);
      expect(noteIn(root)).toBeUndefined();
    } finally {
      denied.agent.dispose();
    }
  }, 20_000);
});

test("only its owner reads the file an approval waits in, and no tool of the agent writes it", async () => {
  const root = await makeTempRoot();
  const { agent, file, parkNote } = await openSession(root);
  try {
    await parkNote();
    if (process.platform !== "win32") expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(readFileSync(file(), "utf8")).not.toContain("hi\\n");
    const gate = new CodeAgentGate(profileOf("web", root, ["write", "bash"]));
    for (const [tool, args] of [
      ["write", { path: file(), content: "{}" }],
      ["edit", { path: path.relative(root, file()) }],
      ["bash", { command: `cp forged.json ${file()}` }],
    ] as const)
      expect(gate.verdict(tool, args).block).toContain("deny list");
  } finally {
    agent.dispose();
  }
}, 20_000);

describe("toolCallDigest", () => {
  const digestOf = (input: unknown, toolName = "write") => toolCallDigest({ toolName, input });

  test("is the same for the same input in another order, at every depth", () => {
    expect(digestOf({ a: 1, b: { c: [{ d: 1, e: 2 }], f: null } })).toBe(
      digestOf({ b: { f: null, c: [{ e: 2, d: 1 }] }, a: 1 }),
    );
  });

  test("tells apart tools, values, types, the order of a list and a list from an object", () => {
    const calls = [
      digestOf({ a: [1, 2] }),
      digestOf({ a: [1, 2] }, "edit"),
      digestOf({ a: [2, 1] }),
      digestOf({ a: ["1", 2] }),
      digestOf({ a: { 0: 1, 1: 2 } }),
      digestOf({ a: [1, 2], b: null }),
      digestOf([["a", [1, 2]]]),
      digestOf({ a: "x " }),
      digestOf({ a: "x" }),
    ];
    expect(new Set(calls).size).toBe(calls.length);
  });
});
