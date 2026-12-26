import { describe, expect, test } from "bun:test";
import { codeAgentCallChars } from "../wire";
import { toolCallParts, visibleText } from "./toolCallParts";

describe("the parts of a call", () => {
  test("a write is its path and its content, an edit its path with each old and new text", () => {
    expect(toolCallParts({ path: "a.ts", content: "one\ntwo\n" })).toEqual([
      { label: "path", text: "a.ts" },
      { label: "content", text: "one\ntwo\n" },
    ]);
    const edits = [
      { oldText: "a", newText: "" },
      { oldText: "b\nc", newText: "d" },
    ];
    expect(toolCallParts({ path: "a.ts", edits })).toEqual([
      { label: "path", text: "a.ts" },
      { label: "edits · 1 · oldText", text: "a" },
      { label: "edits · 1 · newText", text: "" },
      { label: "edits · 2 · oldText", text: "b\nc" },
      { label: "edits · 2 · newText", text: "d" },
    ]);
  });

  test("a command is whole, and every other field of an input is there as well", () => {
    const command = `echo ${"a".repeat(5_000)}\nrm -rf build`;
    expect(toolCallParts({ command, timeout: 20 })).toEqual([
      { label: "command", text: command },
      { label: "timeout", text: "20" },
    ]);
    expect(toolCallParts({ tags: ["x", "y"], on: false, none: null, deep: { a: { b: { c: 1 } } } })).toEqual([
      { label: "tags", text: '[\n  "x",\n  "y"\n]' },
      { label: "on", text: "false" },
      { label: "none", text: "null" },
      { label: "deep · a · b", text: '{\n  "c": 1\n}' },
    ]);
    expect(toolCallParts({})).toEqual([{ label: "input", text: "{}" }]);
    expect(toolCallParts("plain")).toEqual([{ label: "input", text: "plain" }]);
  });

  test("a field too long is cut and says by how much, and a short one beside it is whole", () => {
    const [content, path] = toolCallParts({ content: "x".repeat(codeAgentCallChars), path: "src/a.ts" });
    expect(path).toEqual({ label: "path", text: "src/a.ts" });
    expect(content?.text).toHaveLength(codeAgentCallChars - "src/a.ts".length);
    expect(content?.omitted).toBe("src/a.ts".length);
    const parts = toolCallParts({ a: "x".repeat(300), b: "y".repeat(200), c: "z" }, 201);
    expect(parts.map(({ text, omitted }) => [text.length, omitted])).toEqual([
      [100, 200],
      [100, 100],
      [1, undefined],
    ]);
  });

  test("what is sent keeps to its bound whatever the input holds", () => {
    const sizeOf = (input: unknown) =>
      toolCallParts(input).reduce((sum, { label, text }) => sum + label.length + text.length, 0);
    const labels = 200 * 80;
    expect(sizeOf({ content: "\u202e".repeat(codeAgentCallChars) })).toBeLessThan(codeAgentCallChars + labels);
    const edits = Array.from({ length: 5_000 }, (_, at) => ({ oldText: `old ${at}`, newText: "n".repeat(100) }));
    const parts = toolCallParts({ path: "a.ts", edits });
    expect(parts).toHaveLength(200);
    expect(parts.at(-1)?.label).toBe("9802 more fields");
    expect(sizeOf({ path: "a.ts", edits })).toBeLessThan(codeAgentCallChars + labels);
    expect(sizeOf({ ["k".repeat(1_000_000)]: 1 })).toBeLessThan(100);
  });
});

describe("a text with nothing invisible in it", () => {
  const cases: [name: string, text: string, shown: string, written: number][] = [
    ["a direction mark", "a = \u202e1 = b\u202c", "a = ⟨U+202E⟩1 = b⟨U+202C⟩", 2],
    ["an isolate and a letter mark", "\u2066x\u2069\u200f\u061c", "⟨U+2066⟩x⟨U+2069⟩⟨U+200F⟩⟨U+061C⟩", 4],
    ["an escape sequence that conceals", "\u001b[8mhidden\u001b[0m", "⟨U+001B⟩[8mhidden⟨U+001B⟩[0m", 2],
    ["a return over the line, a backspace", "rm -rf /\recho ok\b", "rm -rf /⟨U+000D⟩echo ok⟨U+0008⟩", 2],
    ["a character of no width", "ad\u200bmin\ufeff\u00ad", "ad⟨U+200B⟩min⟨U+FEFF⟩⟨U+00AD⟩", 3],
    ["a filler that looks like a space", "a\u3164b\u2800", "a⟨U+3164⟩b\u2800", 1],
    ["tag characters", "x\u{e0041}\u{e0042}", "x⟨U+E0041⟩⟨U+E0042⟩", 2],
    ["a line break only some hosts draw", "a\u2028b\u2029c\u0085", "a⟨U+2028⟩b⟨U+2029⟩c⟨U+0085⟩", 3],
    ["half of a pair", "a\ud800b", "a⟨U+D800⟩b", 1],
  ];
  test.each(cases)("writes out %s", (_name, text, shown, written) => {
    expect(visibleText(text)).toEqual({ shown, written });
  });

  test("leaves lines, tabs, other scripts and emoji as they are", () => {
    const text = "if (a) {\n\tb();\n} // 한글, 日本語 é ñ हिन्दी 👨‍👩‍👧 ⚠️ ❤️‍🔥 👍🏽";
    expect(visibleText(text)).toEqual({ shown: text, written: 0 });
  });

  test("counts them in the part and in its label, and cuts no mark in two", () => {
    expect(toolCallParts({ command: "a\u202eb", "c\u202ed": "e" })).toEqual([
      { label: "command", text: "a⟨U+202E⟩b", written: 1 },
      { label: "c⟨U+202E⟩d", text: "e" },
    ]);
    for (let room = 1; room < 8; room += 1) expect(toolCallParts("\u202eb", room)[0]?.text).toBe("");
    expect(toolCallParts("👍👍", 3)[0]).toEqual({ label: "input", text: "👍", omitted: 2 });
  });
});
