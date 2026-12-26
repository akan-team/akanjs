import { describe, expect, test } from "bun:test";
import { ToolOutput } from "./ToolOutput";

describe("ToolOutput.clipped", () => {
  test("a result inside the ceiling is handed back untouched", () => {
    const result = { id: "c1", name: "readState", result: { rows: [1, 2, 3] }, changes: [{ name: "count", value: 3 }] };
    expect(ToolOutput.clipped(result)).toEqual(result);
  });

  test("an enormous value becomes a clipped string that says what it was", () => {
    const huge = { data: "x".repeat(ToolOutput.limit * 3) };
    const clipped = ToolOutput.clipped({ id: "c1", name: "readState", result: huge });
    const text = clipped.result as string;
    expect(typeof text).toBe("string");
    expect(text).toContain("Truncated");
    expect(text).toContain(String(JSON.stringify(huge).length));
    // The note leads, so a reader and a provider that truncates further both see the ceiling before the value.
    expect(text.startsWith("[Truncated")).toBe(true);
    expect(text.length).toBeLessThan(ToolOutput.limit * 1.2);
  });

  test("a change's value is bounded too, since a diff carries whatever the screen holds", () => {
    const clipped = ToolOutput.clipped({
      id: "c1",
      name: "setRows",
      changes: [
        { name: "rows", value: "y".repeat(ToolOutput.limit * 2) },
        { name: "count", value: 2 },
      ],
    });
    expect(typeof clipped.changes?.[0].value).toBe("string");
    expect(String(clipped.changes?.[0].value)).toContain("Truncated");
    expect(clipped.changes?.[1].value).toBe(2);
  });

  test("a key absent on the way in stays absent, since an added one reads as a value the tool returned", () => {
    expect(ToolOutput.clipped({ id: "c1", name: "bump" })).toEqual({ id: "c1", name: "bump" });
    expect("result" in ToolOutput.clipped({ id: "c1", name: "bump" })).toBe(false);
  });

  test("a tool that returned nothing does not gain a value on the way through", () => {
    expect(ToolOutput.clipped({ id: "c1", name: "bump", result: undefined }).result).toBeUndefined();
  });
});

describe("ToolOutput.clipped on relayed JSON", () => {
  test("passes a change entry that is no object through, and still clips one that is", () => {
    const clipped = ToolOutput.clipped({
      id: "c1",
      name: "t",
      changes: [null, 3, { name: "r", value: "x".repeat(30_000) }],
    });
    const [none, three, change] = clipped.changes ?? [];
    expect([none, three]).toEqual([null, 3]);
    expect(String((change as { value: unknown }).value)).toStartWith("[Truncated");
  });
});

describe("ToolOutput.tokensOf", () => {
  test("estimates four characters to a token over the whole result", () => {
    const tokens = ToolOutput.tokensOf({ id: "c1", name: "readState", result: "z".repeat(4_000) });
    expect(tokens).toBeGreaterThan(1_000);
    expect(tokens).toBeLessThan(1_100);
  });
});

describe("ToolOutput.deduped", () => {
  const approval = (at: number, approved: number) => ({
    id: `c${at}`,
    name: "approveTask",
    result: { id: `t${at}`, status: "approved" },
    changes: [{ name: "taskList", value: { approved, pending: 8 - approved } }],
  });

  test("a batch that touched one resource eight times reports it once, as it finally stands", () => {
    const deduped = ToolOutput.deduped(Array.from({ length: 8 }, (_, at) => approval(at + 1, at + 1)));
    expect(deduped.filter((result) => result.changes?.length)).toHaveLength(1);
    expect(deduped[7].changes?.[0].value).toEqual({ approved: 8, pending: 0 });
    // What each call did is still its own result, so nothing about the batch is lost with the stale copies.
    expect(deduped.map((result) => result.result)).toEqual(
      Array.from({ length: 8 }, (_, at) => ({ id: `t${at + 1}`, status: "approved" })),
    );
  });

  test("a resource only one call touched keeps its value where it is", () => {
    const deduped = ToolOutput.deduped([
      { id: "c1", name: "setTitle", changes: [{ name: "taskForm", value: { title: "a" } }] },
      { id: "c2", name: "refresh", changes: [{ name: "taskList", value: [1] }] },
    ]);
    expect(deduped[0].changes).toEqual([{ name: "taskForm", value: { title: "a" } }]);
    expect(deduped[1].changes).toEqual([{ name: "taskList", value: [1] }]);
  });

  test("a result whose every change was superseded carries no empty changes array", () => {
    const deduped = ToolOutput.deduped([approval(1, 1), approval(2, 2)]);
    expect("changes" in deduped[0]).toBe(false);
    expect(deduped[1].changes).toHaveLength(1);
  });

  test("a batch with nothing to drop is handed back as it came", () => {
    const results = [{ id: "c1", name: "readState", result: 1 }];
    expect(ToolOutput.deduped(results)).toEqual(results);
  });
});

test("a page that bounds a tool's answer does not load what writes a summary", async () => {
  const built = await Bun.build({ entrypoints: [`${import.meta.dir}/ToolOutput.ts`], target: "browser" });
  const code = await built.outputs[0]?.text();
  expect(code).toContain("class ToolOutput");
  for (const absent of ["class Compaction", "class Transcript"]) expect(code).not.toContain(absent);
});
