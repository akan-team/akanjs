import { describe, expect, test } from "bun:test";
import { UndoPlay } from "./codeSnapshotPlay.fixture";

/** Sequences the random test once stopped at, cut to the acts that matter. A new one belongs here under a name. */
const failedOnce: Record<string, string> = {
  "a redo onto a file that was written since": `
    prompt, person write mine.ts, agent move mine.ts agent.ts, undo, person write agent.ts, redo`,
  "a redo after the agent let the files change places": `
    person write both.ts, person write lib/b.ts, prompt, agent move lib/b.ts agent.ts, undo all,
    agent swap both.ts agent.ts, redo`,
  "a redo of what the agent had written over the person's": `
    prompt, person write lib/a.ts, agent copy both.ts lib/a.ts, undo, redo, undo`,
  "a redo of a file the person moved away and back": `
    prompt, person write both.ts, undo all, person move both.ts new.ts, person move new.ts both.ts, redo`,
  "a text of an earlier prompt whose place was taken after it moved": `
    prompt, person write new.ts, person write lib/a.ts, agent rewrite new.ts lib/b.ts, prompt, agent folder,
    person write lib/b.ts, undo`,
  "a text a tool had added to, moved with its folder": `
    prompt, person write lib/a.ts, agent tool-add lib/a.ts, agent folder, person write lib/a.ts, undo`,
  "a text a command had added to, moved after an undo": `
    prompt, person write new.ts, agent add new.ts, prompt, undo, agent move new.ts agent.ts, person write new.ts, undo`,
  "a text put back where a command had moved it": `
    prompt, person write mine.ts, agent move mine.ts lib/b.ts, agent tool lib/b.ts, person write mine.ts, undo`,
  "a folder that moved, taken back with all": `
    prompt, person write lib/a.ts, agent rewrite lib/a.ts lib/b.ts, person write lib/a.ts, undo all`,
  "a file that is older than the checkpoint, moved by the person": `
    person delete agent.ts, prompt, person write both.ts, person move both.ts agent.ts, undo all`,
  "two texts for one name, one of them moved there": `
    prompt, person write lib/b.ts, person write mine.ts, agent move mine.ts lib/b.ts, person write mine.ts, undo`,
  "two texts for one name, one of them of an earlier prompt": `
    person delete agent.ts, agent rewrite both.ts agent.ts, prompt, person write both.ts, agent move agent.ts both.ts,
    person write agent.ts, undo`,
  "files that changed places after a stash": `
    prompt, person write both.ts, prompt, agent stash, person write lib/a.ts, agent swap both.ts lib/a.ts, undo`,
  "a text stashed in one prompt and popped in the next": `
    prompt, person write new.ts, person write mine.ts, agent shelve new.ts, prompt, agent unshelve new.ts, undo`,
};

describe("what a person wrote is in some file after every undo and redo", () => {
  test.each(Object.entries(failedOnce))(
    "%s",
    async (_, acts) => {
      expect(await UndoPlay.run(acts.split(",").map((act) => act.trim()))).toBeUndefined();
    },
    60_000,
  );

  //? In CI always the same few. For more, name how many and from which seed on: AKAN_UNDO_RUNS=500 AKAN_UNDO_SEED=1000.
  const runs = Number(process.env.AKAN_UNDO_RUNS ?? 2);
  const length = process.env.AKAN_UNDO_RUNS ? 30 : 15;
  const first = Number(process.env.AKAN_UNDO_SEED ?? 1);
  test(
    "in random sequences",
    async () => {
      const failed: unknown[] = [];
      for (let seed = first; seed < first + runs; seed += 1)
        await UndoPlay.run(UndoPlay.random(seed, length)).catch((error: unknown) => failed.push(error));
      if (failed.length) throw new AggregateError(failed, `${failed.length} of ${runs} sequences failed`);
      expect(failed).toEqual([]);
    },
    runs * 30_000,
  );
});
