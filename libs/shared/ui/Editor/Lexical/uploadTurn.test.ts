import { describe, expect, it } from "bun:test";
import { sleep } from "akanjs/common";

import { UploadTurn } from "./uploadTurn";

describe("UploadTurn", () => {
  const paste = async (editor: object, landed: string[], files: { name: string; isRefused?: boolean }[]) => {
    for (const { name, isRefused } of files)
      await UploadTurn.run(editor, async () => {
        await sleep(5);
        if (!isRefused) landed.push(name);
        return !isRefused;
      });
  };

  it("waits for every file of one paste, which upload one after another", async () => {
    const [editor, landed] = [{}, [] as string[]];
    void paste(editor, landed, [{ name: "a" }, { name: "b" }, { name: "c" }]);
    expect(UploadTurn.isRunning(editor)).toBe(true);
    expect(await UploadTurn.settle(editor)).toBe(true);
    expect(landed).toEqual(["a", "b", "c"]);
    expect(UploadTurn.isRunning(editor)).toBe(false);
  });

  it("says so when a file did not make it", async () => {
    const editor = {};
    void paste(editor, [], [{ name: "a", isRefused: true }, { name: "b" }]);
    expect(await UploadTurn.settle(editor)).toBe(false);
    expect(await UploadTurn.settle(editor)).toBe(true);
  });

  it("leaves another editor alone", async () => {
    void paste({}, [], [{ name: "a" }]);
    expect(UploadTurn.isRunning({})).toBe(false);
  });
});
