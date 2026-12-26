import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { FileJournal } from "./fileJournal";

const makeTempRoot = tempDirs("akan-file-journal-");

describe("FileJournal", () => {
  test("puts back what was there, and takes away what was not", async () => {
    const root = await makeTempRoot();
    const kept = path.join(root, "kept.json");
    const made = path.join(root, "native/login");
    writeFileSync(kept, "before");
    const journal = new FileJournal([kept, made, path.join(root, "native/native.lock.json")]);
    mkdirSync(path.join(made, "src"), { recursive: true });
    writeFileSync(path.join(made, "src/index.ts"), "");
    writeFileSync(kept, "after");
    journal.restore();
    expect(readFileSync(kept, "utf8")).toBe("before");
    expect(existsSync(path.join(root, "native"))).toBe(false);
  });

  test("a folder that somebody else has used meanwhile stays, and so does everything once the command is through", async () => {
    const root = await makeTempRoot();
    const made = path.join(root, "native/login/native-plugin.json");
    const journal = new FileJournal([made]);
    mkdirSync(path.dirname(made), { recursive: true });
    writeFileSync(made, "{}");
    writeFileSync(path.join(root, "native/notes.md"), "mine");
    journal.restore();
    expect(existsSync(path.dirname(made))).toBe(false);
    expect(readFileSync(path.join(root, "native/notes.md"), "utf8")).toBe("mine");

    const through = new FileJournal([made]);
    mkdirSync(path.dirname(made));
    writeFileSync(made, "{}");
    through.close();
    through.restore();
    expect(existsSync(made)).toBe(true);
  });
});
