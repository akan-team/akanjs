import { describe, expect, test } from "bun:test";
import signalOf from "../templates/module/__model__.signal";
import { openReadsNote } from "./openReads";

const signal = (sharedGuards: boolean) =>
  signalOf(null, { Model: "Memo", model: "memo", models: "memos", sysName: "demo" }, { sharedGuards });

describe("openReadsNote", () => {
  test.each([true, false])("names what the scaffold leaves open, with the guards of libs/shared %p", (sharedGuards) => {
    expect(openReadsNote("memo", signal(sharedGuards))).toBe(
      "Anybody can read memo until its guards change: `get` and `inPublic` in lib/memo/memo.signal.ts.",
    );
  });

  test("names no guard that was shut, and says nothing once all are", () => {
    const shutGet = signal(true).replace("get: Public", "get: Admin");
    expect(openReadsNote("memo", shutGet)).toBe(
      "Anybody can read memo until its guards change: `inPublic` in lib/memo/memo.signal.ts.",
    );
    expect(openReadsNote("memo", shutGet.replace("guards: [Public]", "guards: [Admin]"))).toBeNull();
  });
});
