import { describe, expect, test } from "bun:test";
import { toolCallParts } from "../agent/toolCallParts";
import type { CodeAgentApprovalRequest } from "../wire";
import { CodeTuiApproval } from "./CodeTuiApproval";
import { CodeTuiLines } from "./CodeTuiLines";
import { CodeTuiParts } from "./CodeTuiParts";

const width = 78;
const ask = (summary: string, input?: unknown, room?: number): CodeAgentApprovalRequest => ({
  approvalId: "a1",
  toolCallId: "c0",
  name: summary.split(" ")[0] ?? "",
  summary,
  policy: "all",
  ...(input === undefined ? {} : { input: toolCallParts(input, room) }),
});
const card = (request: CodeAgentApprovalRequest, approved?: boolean) =>
  CodeTuiParts.lines(
    [{ kind: "approval", id: "a1", request, ...(approved === undefined ? {} : { approved }) }],
    width,
  ).map((line) => CodeTuiLines.text(line).trimEnd());
const whole = (request: CodeAgentApprovalRequest) =>
  CodeTuiLines.rows(CodeTuiApproval.rows(request), width, "all").map((line) => CodeTuiLines.text(line).trimEnd());
const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at + 1}`);

describe("an approval in the terminal", () => {
  test("an engine that sends no input, and a command the title holds, are drawn as they were", () => {
    expect(card(ask("write a.ts"))).toEqual(["? write a.ts"]);
    expect(card(ask("run: git status", { command: "git status" }))).toEqual(["? run: git status"]);
    expect(card(ask("write a.ts"), true)).toEqual(["? write a.ts", "  approved"]);
  });

  test("shows where the call writes and what, and folds once it is answered", () => {
    const request = ask("edit a.ts", { path: "a.ts", edits: [{ oldText: "if (a) {\n\tb();\n}", newText: "" }] });
    expect(card(request)).toEqual([
      "? edit a.ts",
      "  path  a.ts",
      "  edits · 1 · oldText",
      "  │ if (a) {",
      "  │     b();",
      "  │ }",
      "  edits · 1 · newText  (empty)",
    ]);
    expect(card(request, false)).toEqual(["? edit a.ts", "  denied"]);
  });

  test("shows the start of a long one, the number of lines that are not shown, and the key that shows them", () => {
    const request = ask("write a.ts", { path: "a.ts", content: lines(100).join("\n") });
    const shown = card(request);
    expect(shown).toHaveLength(1 + CodeTuiApproval.startRows + 1);
    expect(shown.slice(-2)).toEqual(["  │ line 10", "  … 90 more lines · v reads all of it"]);
    expect(whole(request)).toEqual(["  path  a.ts", "  content", ...lines(100).map((line) => `  │ ${line}`)]);
  });

  test("says that a line goes on, whatever its width is made of", () => {
    const long = card(ask("run: x…", { command: "x".repeat(3_000), timeout: 20 }));
    expect(long).toHaveLength(1 + CodeTuiApproval.startRows + 1);
    expect(long.at(-1)).toBe("  … the rest of this line and 1 more line · v reads all of it");
    const flat = card(ask("run: x…", { command: `x${"\u0301".repeat(3_000)}rm` }));
    expect(flat.at(-1)).toBe("  … the rest of this line · v reads all of it");
  });

  test("says first what is left out and what is written out", () => {
    const request = ask("write a.ts", { path: "a.ts", content: `a\u202eb${"c".repeat(100)}` }, 60);
    expect(card(request).slice(1, 6)).toEqual([
      "  ! content: its last 54 characters are too much for this card and are not in",
      "  it",
      "  ! content: 1 invisible character written out, like ⟨U+202E⟩",
      "  path  a.ts",
      `  content  a⟨U+202E⟩b${"c".repeat(46)}`,
    ]);
    expect(whole(request).at(-1)).toBe("  … 54 more characters left out");
  });

  test("no line of a text can pass for one of the card's own", () => {
    const fake = ["  path  safe.txt", "? run: ls", "  … 0 more lines · v reads all of it", "  approved"];
    const shown = whole(ask("write a.ts", { path: "a.ts", content: fake.join("\n") }));
    expect(shown.slice(2)).toEqual(fake.map((line) => `  │ ${line}`));
    const wrapped = whole(ask("run: x…", { command: `echo ${"a ".repeat(60)}  path  safe.txt` }));
    expect(wrapped.slice(1).every((line) => line.startsWith(" ".repeat("  command  ".length)))).toBe(true);
  });

  test("a title of several lines is one", () => {
    expect(CodeTuiApproval.title(ask("run: a\n  b"))).toBe("run: a ⏎ b");
  });
});
