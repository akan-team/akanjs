import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { scriptedAgents } from "./codeAgentScript.fixture";

const { makeTempRoot, open, profileOf } = scriptedAgents("akan-code-model-");
const other = { provider: "deepseek", id: "deepseek-v4-pro" };
const openWith = async (override: object, options: Parameters<typeof open>[2] = {}) => {
  const root = await makeTempRoot();
  const home = path.join(root, "home");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const providers = { [other.provider]: { modelOverrides: { [other.id]: override } } };
  writeFileSync(path.join(home, "models.json"), JSON.stringify({ providers }));
  return await open(root, profileOf("local", root), options);
};

describe("the model of a session", () => {
  test("the catalogue names every provider in order, the ones with a key, and the model in use", async () => {
    const { agent } = await openWith({});
    try {
      const inUse = () =>
        agent
          .catalogue()
          .flatMap(({ id: provider, models }) =>
            models.flatMap(({ id, current }) => (current ? [{ provider, id }] : [])),
          );
      const ids = agent.catalogue().map(({ id }) => id);
      expect(ids.length).toBeGreaterThan(1);
      expect(ids).toEqual(ids.toSorted((a, b) => a.localeCompare(b)));
      expect(agent.catalogue().find(({ id }) => id === other.provider)?.authorized).toBe(true);
      expect(inUse()).toEqual([akanCodeDefaultModel]);
      await agent.setModel(other);
      expect(inUse()).toEqual([other]);
      expect(agent.info.model).toMatchObject(other);
    } finally {
      agent.dispose();
    }
  });

  test("a model nobody knows is refused, and the session keeps the one it has", async () => {
    const { agent, events } = await openWith({});
    try {
      await expect(agent.setModel({ provider: "deepseek", id: "no-such-model" })).rejects.toThrow(
        "Unknown model: deepseek/no-such-model",
      );
      expect(agent.info.model).toMatchObject(akanCodeDefaultModel);
      expect(events).toEqual([]);
    } finally {
      agent.dispose();
    }
  });

  test("a switch to a window too small for the chosen compaction says so, then announces the session", async () => {
    const { agent, events } = await openWith({ contextWindow: 40_000 }, { autoCompactTokens: 500_000 });
    try {
      expect(agent.info).toMatchObject({ autoCompactTokens: 500_000 });
      await agent.setModel(other);
      expect(events).toMatchObject([
        { type: "notice", level: "warning", message: expect.stringContaining("Autocompact is back to the default.") },
        { type: "session", info: { model: other, contextTokens: 40_000 } },
      ]);
      expect(agent.info.autoCompactTokens).toBeUndefined();
    } finally {
      agent.dispose();
    }
  });
});

describe("the effort of a session", () => {
  test("a reasoning model takes a level it offers, and the session frame names the one that took", async () => {
    const { agent, all } = await openWith({});
    try {
      const efforts = agent.efforts();
      expect(efforts).toContain(agent.info.effort ?? "off");
      for (const effort of efforts) {
        agent.setEffort(effort);
        expect(agent.info.effort).toBe(effort);
      }
      expect(all("session").map(({ info }) => info.effort)).toEqual(efforts);
    } finally {
      agent.dispose();
    }
  });

  test("a model that does not reason offers none, has none and refuses one", async () => {
    const { agent, events } = await openWith({ reasoning: false }, { model: other });
    try {
      expect(agent.efforts()).toEqual([]);
      expect(agent.info.effort).toBeUndefined();
      expect(() => agent.setEffort("high")).toThrow("deepseek-v4-pro does no reasoning");
      expect(events).toEqual([]);
    } finally {
      agent.dispose();
    }
  });
});
