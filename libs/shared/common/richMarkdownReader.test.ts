import { describe, expect, it } from "bun:test";

import { RichMarkdownReader } from "./richMarkdownReader";

interface Node {
  type: string;
  text?: string;
  format?: number | string;
  children?: Node[];
  [key: string]: unknown;
}

const blocks = (markdown: string) => (RichMarkdownReader.read(markdown).root as { children: Node[] }).children;
const texts = (node: Node): string[] =>
  node.type === "text" ? [node.text ?? ""] : (node.children ?? []).flatMap((child) => texts(child));

describe("RichMarkdownReader lists", () => {
  it("nests by indentation the way Lexical stores it: a wrapper item, a depth indent, and no number for the wrapper", () => {
    const [list] = blocks("- a\n  - b\n  - c\n- d");
    expect(list.children?.map((item) => [item.indent, item.value, item.children?.[0]?.type])).toEqual([
      [0, 1, "text"],
      [0, 2, "list"],
      [0, 2, "text"],
    ]);
    const nested = list.children?.[1].children?.[0];
    expect(nested?.children?.map((item) => [item.indent, texts(item).join("")])).toEqual([
      [1, "b"],
      [1, "c"],
    ]);
  });

  it("reads a list that opens indented as an outer list holding only the nested one", () => {
    const [list] = blocks("  - tabbed in");
    expect(list.children?.length).toBe(1);
    expect(list.children?.[0].children?.[0].type).toBe("list");
    expect(list.children?.[0].children?.[0].children?.[0].indent).toBe(1);
  });

  it("reads task items as a checklist and keeps an ordered list's own start", () => {
    const [check] = blocks("- [x] done\n- [ ] todo");
    expect(check.listType).toBe("check");
    expect(check.children?.map((item) => item.checked)).toEqual([true, false]);
    const [ordered] = blocks("3. three\n4. four");
    expect([ordered.listType, ordered.start, ordered.tag]).toEqual(["number", 3, "ol"]);
  });

  it("keeps two lists apart across a `<!-- -->` line and merges them without one", () => {
    expect(blocks("- a\n\n<!-- -->\n\n- b").map((block) => block.type)).toEqual(["list", "list"]);
    expect(blocks("- a\n\n<!-- \u2028 -->\n\n- b").map((block) => block.type)).toEqual(["list", "list"]);
    expect(blocks("- a\n\n- b").map((block) => block.type)).toEqual(["list"]);
  });
});

describe("RichMarkdownReader tables", () => {
  it("reads a GFM table with a header row, unescaping a pipe even inside a code span", () => {
    const [table] = blocks("| a | b |\n| --- | --- |\n| `x\\|y` | c<br>d |");
    const [header, body] = table.children ?? [];
    expect(header.children?.map((cell) => cell.headerState)).toEqual([1, 1]);
    expect(body.children?.map((cell) => cell.headerState)).toEqual([0, 0]);
    expect(body.children?.[0].children?.[0].children?.[0]).toMatchObject({ text: "x|y", format: 16 });
    expect(body.children?.[1].children?.[0].children?.map((node) => node.type)).toEqual(["text", "linebreak", "text"]);
  });

  it("reads an HTML table carrying what GFM cannot: header states, spans, a fill and an indented paragraph", () => {
    const [table] = blocks(
      [
        "<table>",
        '<tr><th data-header="3">a</th><th data-header="2">b</th></tr>',
        '<tr><th colspan="2" data-bg="#eee"><p data-indent="1">c</p></th><td>d</td></tr>',
        "</table>",
      ].join("\n"),
    );
    const [first, second] = table.children ?? [];
    expect(first.children?.map((cell) => cell.headerState)).toEqual([3, 2]);
    expect(second.children?.[0]).toMatchObject({ headerState: 1, colSpan: 2, backgroundColor: "#eee" });
    expect(second.children?.[0].children?.[0].indent).toBe(1);
    expect(second.children?.[1].headerState).toBe(0);
  });
});

describe("RichMarkdownReader blocks", () => {
  it("reads a mermaid fence with its size and alignment", () => {
    expect(blocks("```mermaid width=640 align=left\ngraph TD\n```")[0]).toEqual({
      type: "akan-mermaid",
      version: 1,
      code: "graph TD",
      width: 640,
      align: "left",
    });
  });

  it("reads an image on a line of its own", () => {
    expect(blocks("![logo](https://x.com/a.png)")[0]).toMatchObject({ type: "akan-image", src: "https://x.com/a.png" });
  });

  it("reads an akan-node fence verbatim, and one naming an unregistered node as the code block it looks like", () => {
    const callout = { type: "akan-callout", version: 1, children: [] };
    expect(blocks(`\`\`\`akan-node\n${JSON.stringify(callout)}\n\`\`\``)[0]).toEqual(callout);
    const [code] = blocks('```akan-node\n{"type":"script"}\n```');
    expect(code.type).toBe("code");
    expect(texts(code).join("")).toBe('{"type":"script"}');
  });

  it("reads `<br>` as an empty paragraph and a lone backslash as an empty line inside one", () => {
    expect(blocks("<br>")[0].children).toEqual([]);
    expect(blocks("a\n\\\nb")[0].children?.map((node) => node.type)).toEqual([
      "text",
      "linebreak",
      "linebreak",
      "text",
    ]);
  });

  it("keeps the spaces around a heading's text", () => {
    expect(texts(blocks("###  title ")[0])).toEqual([" title "]);
  });
});

describe("RichMarkdownReader inline", () => {
  it("honours backslash escapes and never opens `_` inside a word", () => {
    expect(blocks("\\*not italic\\* and snake_case_name")[0].children).toEqual([
      expect.objectContaining({ text: "*not italic* and snake_case_name", format: 0 }),
    ]);
    expect(blocks("an _italic_ word")[0].children?.[1]).toMatchObject({ text: "italic", format: 2 });
  });

  it("reads highlight, a bare autolink and an autolink whose text is not its url", () => {
    expect(blocks("==hot==")[0].children?.[0]).toMatchObject({ text: "hot", format: 128 });
    expect(blocks("<https://a.com>")[0].children?.[0]).toMatchObject({ type: "autolink", url: "https://a.com" });
    expect(blocks("[a.com](<https://a.com/>)")[0].children?.[0]).toMatchObject({
      type: "autolink",
      url: "https://a.com/",
    });
  });

  it("links a bare url, shown decoded, and leaves the sentence's punctuation and particles outside it", () => {
    const linksOf = (markdown: string) =>
      (blocks(markdown)[0].children ?? [])
        .filter((node) => node.type === "autolink")
        .map((node) => [node.url, texts(node).join("")]);
    expect(linksOf("지도: https://map.naver.com/p/search/%EC%84%9C%EC%9A%B8%20450 입니다.")).toEqual([
      ["https://map.naver.com/p/search/%EC%84%9C%EC%9A%B8%20450", "https://map.naver.com/p/search/서울 450"],
    ]);
    expect(linksOf("see https://a.com/x. and https://a.com에서")).toEqual([
      ["https://a.com/x", "https://a.com/x"],
      ["https://a.com", "https://a.com"],
    ]);
    expect(linksOf("(see https://en.wikipedia.org/wiki/Foo_(bar))")).toEqual([
      ["https://en.wikipedia.org/wiki/Foo_(bar)", "https://en.wikipedia.org/wiki/Foo_(bar)"],
    ]);
    expect(linksOf("x https://a.com/%E2%80%AEevil")).toEqual([
      ["https://a.com/%E2%80%AEevil", "https://a.com/%E2%80%AEevil"],
    ]);
    expect(linksOf("`https://a.com` and **https://b.com**")).toEqual([["https://b.com", "https://b.com"]]);
    expect(blocks("[https://a.com/a](https://a.com/b)")[0].children?.[0]).toMatchObject({
      type: "link",
      url: "https://a.com/b",
      children: [{ type: "text", text: "https://a.com/a" }],
    });
  });

  it("reads a link title and leaves rel/target to the editor's default", () => {
    expect(blocks('[a](https://a.com "A \\"quoted\\" title")')[0].children?.[0]).toMatchObject({
      type: "link",
      url: "https://a.com",
      title: 'A "quoted" title',
      rel: null,
      target: null,
    });
  });
});

describe("RichMarkdownReader spans", () => {
  const sample =
    "\n# title\ntext\nmore\n\n\n- a\n\n- b\n1. c\n\n```\ncode\n\n- not a list\n```\n<!-- -->\n| a |\n| - |\n| 1 |\r\n> q\n";

  it("names the lines each block was read from, a block per span unless two lists touch", () => {
    const lines = sample.replace(/\r\n?/g, "\n").split("\n");
    const spans = RichMarkdownReader.readSpans(sample);
    expect(spans.map(({ nodes, from, to }) => [(nodes as Node[]).map((node) => node.type), from, to])).toEqual([
      [["heading"], 1, 2],
      [["paragraph"], 2, 4],
      [["list", "list"], 6, 10],
      [["code"], 11, 16],
      [["table"], 17, 20],
      [["quote"], 20, 21],
    ]);
    const covered = new Set(spans.flatMap(({ from, to }) => lines.slice(from, to).map((_, idx) => from + idx)));
    expect(lines.filter((_, idx) => !covered.has(idx))).toEqual(["", "", "", "", "<!-- -->", ""]);
  });

  it("holds the same blocks, in order, as a plain read", () => {
    expect(RichMarkdownReader.readSpans(sample).flatMap((span) => span.nodes)).toEqual(blocks(sample));
    expect(RichMarkdownReader.readSpans("")).toEqual([]);
    expect(RichMarkdownReader.readSpans("```\nnever closed")).toMatchObject([{ from: 0, to: 2 }]);
  });
});

describe("RichMarkdownReader on hostile text", () => {
  const row = (cells: string) => `<table>\n<tr>${cells}</tr>\n</table>`;

  it("keeps a cell whose only closer follows a lone backslash, and ends it at the first closer that is not hidden", () => {
    expect(texts(blocks(row("<td>C:\\</td>"))[0])).toEqual(["C:\\"]);
    expect(texts(blocks(row("<td>a\\</td>b</td><td>c</td>"))[0])).toEqual(["a</td>b", "c"]);
    expect(texts(blocks(row("<td>a</th><th>b</th>"))[0])).toEqual(["b"]);
  });

  it("reads a bracket that opens no link as text and the link after it as a link", () => {
    const [paragraph] = blocks("[[a] @[b] [c](https://a.b) @[d](mention:user/1)");
    expect(paragraph.children?.map((node) => node.type)).toEqual(["text", "link", "text", "akan-mention"]);
  });

  // In a child, because a pattern that backtracks holds its thread and no test timeout can end it.
  it("takes time in proportion to the text", () => {
    const shapes: Record<string, string> = {
      cell: row(`<td>${"\\a".repeat(20_000)}`).repeat(4),
      paragraph: row(`<td><p>${"\\a".repeat(20_000)}</td>`),
      openers: row("<td>".repeat(20_000)),
      rows: `<table>\n${"<tr>".repeat(20_000)}\n</table>`,
      escapes: "\\*".repeat(20_000),
      emphasis: "**a\\".repeat(20_000),
      codes: "`a` ".repeat(20_000),
      labels: "@[a".repeat(20_000),
      tail: `${"[".repeat(20_000)}](${"x".repeat(20_000)}`,
    };
    const script = `const { RichMarkdownReader } = await import(${JSON.stringify(`${import.meta.dir}/richMarkdownReader.ts`)});
for (const text of await Bun.stdin.json()) RichMarkdownReader.read(text);`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      timeout: 10_000,
      stdin: Buffer.from(JSON.stringify(Object.values(shapes))),
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
  }, 20_000);

  it("finishes on long fences, rules and a wide table over short rows, in a process that can be stopped", () => {
    const script = `const { RichMarkdownReader } = await import(${JSON.stringify(`${import.meta.dir}/richMarkdownReader.ts`)}); for (const text of [String.fromCharCode(96).repeat(300_000), "~".repeat(300_000), "* ".repeat(200_000) + "a", "|".repeat(60_000) + "\\n" + "|-".repeat(60_000) + "|\\n" + "|a|\\n".repeat(60_000)]) RichMarkdownReader.read(text);`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      timeout: 5_000,
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
  }, 20_000);

  it("nests a list no deeper than a document is drawn, however far a line is indented", () => {
    const depthOf = (node: Node): number => 1 + Math.max(0, ...(node.children ?? []).map(depthOf));
    for (const markdown of [
      `${" ".repeat(200_000)}- far`,
      `${Array.from({ length: 2_000 }, (_, level) => `${" ".repeat(level)}- far`).join("\n")}`,
    ]) {
      const [list] = blocks(markdown);
      expect(texts(list)).toContain("far");
      expect(depthOf(list)).toBeLessThan(100);
    }
  });

  it("reads an island nested past any document as the code it looks like", () => {
    const island = `${'{"type":"quote","children":['.repeat(5_000)}${"]}".repeat(5_000)}`;
    expect(blocks(`\`\`\`akan-node\n${island}\n\`\`\``)[0].type).toBe("code");
  });
});
