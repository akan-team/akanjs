import { describe, expect, it } from "bun:test";

import { MentionGrammar } from "./mentionGrammar";

describe("MentionGrammar.matchesIn", () => {
  it("finds each mention with its label and where it stands", () => {
    const text = "hi @[a](mention:user/1) and @[b\\]c](mention:user/2)";
    expect([...MentionGrammar.matchesIn(text)].map((match) => [match.index, match[1]])).toEqual([
      [3, "a"],
      [28, "b\\]c"],
    ]);
  });

  it("finishes on mentions that never close, in a process that can be stopped", () => {
    const script = `const { MentionGrammar } = await import(${JSON.stringify(`${import.meta.dir}/mentionGrammar.ts`)}); for (const shape of ["@[", "@[a", "@[a]("]) Array.from(MentionGrammar.matchesIn(shape.repeat(200_000)));`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      timeout: 5_000,
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
  }, 20_000);
});
