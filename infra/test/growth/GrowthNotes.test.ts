import { expect, test } from "bun:test";
import { GrowthNotes } from "./GrowthNotes";

test("adds up the lines of every commit that names a thing, and reads none without an amount or a reason", () => {
  const notes = GrowthNotes.parse(
    [
      "feat: a client of its own\n\nGrows: server.js by 12 KB: the client is part of the server now\n",
      "feat: more of it\n\n  Grows: server.js by 1.5 KB: retries\nGrows: akan /:lang/docs by 30 KB: a live editor",
      "docs: a rule\n\nGrows: .claude/rules/akan/page.md by 900 bytes: guards\nGrows: akan page files (most) by 2 files: icons",
      "chore: nothing\n\nGrows: csr/ by 9 KB:\nGrows: csr/ a lot: why\nIt Grows: csr/ by 9 KB: why",
    ].join("\n"),
  );
  expect(notes.allowed("server.js")).toBe(13_824);
  expect(notes.allowed("akan pages", "akan /:lang/docs")).toBe(30_720);
  expect(notes.allowed(".claude/rules/akan/page.md")).toBe(900);
  expect(notes.allowed("akan page files (most)")).toBe(2);
  expect(notes.allowed("csr/")).toBe(0);
});

test("reads back the line it asks for once the reason is filled in", () => {
  const line = GrowthNotes.example("csr/", 10_000, "KB");
  expect(line).toBe("Grows: csr/ by 10 KB: <why>");
  expect(GrowthNotes.parse(line).allowed("csr/")).toBe(10_240);
});
