import { describe, expect, it } from "bun:test";

import { NotionClipboard } from "./notionPastePlugin.util";

const notionHtml = (body: string) =>
  `<meta charset="utf-8"><!-- notionvc: 3f7c2a8e-1b4d-4c9a-9e21-6d0a5b7f8c13 -->${body}<!-- notionvc: 3f7c2a8e-1b4d-4c9a-9e21-6d0a5b7f8c13 -->`;

describe("NotionClipboard", () => {
  it("knows Notion by its clipboard comment, its own clipboard types or its class names", () => {
    expect(NotionClipboard.isNotion({ types: ["text/html", "text/plain"], html: notionHtml("<p>a</p>") })).toBe(true);
    expect(NotionClipboard.isNotion({ types: ["text/plain", "text/_notion-blocks-v3-production"], html: "" })).toBe(
      true,
    );
    expect(NotionClipboard.isNotion({ types: ["text/html"], html: '<div class="notion-page-content">a</div>' })).toBe(
      true,
    );
    const docs = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-4b1c"><p>a</p></b>';
    expect(NotionClipboard.isNotion({ types: ["text/html", "text/plain"], html: docs })).toBe(false);
  });

  it("reads Notion's text/plain as Markdown when it holds blocks, and leaves a lone paragraph to the HTML", () => {
    const text = "## Plan\n\n- [ ] Book the room\n\n```ts\nconst a = 1;\n```";
    expect(NotionClipboard.markdownOf({ types: ["text/html"], html: notionHtml("<h2>Plan</h2>"), text })).toBe(text);
    expect(
      NotionClipboard.markdownOf({
        types: ["text/html"],
        html: notionHtml("<p>Ship the <strong>import</strong></p>"),
        text: "Ship the **import**",
      }),
    ).toBeNull();
  });

  it("leaves every other clipboard alone, Markdown-looking or not", () => {
    expect(NotionClipboard.markdownOf({ types: ["text/plain"], html: "", text: "# Title\n\n- one" })).toBeNull();
    expect(
      NotionClipboard.markdownOf({ types: ["text/html"], html: "<h1>Title</h1>", text: "# Title\n\n- one" }),
    ).toBeNull();
  });

  it("turns rows Notion copied tab-separated into a table, outside code only", () => {
    const text = ["Tools", "", "Tool\tOwner", "Slack\tKim", "Jira\tPark | Lee", "", "```", "a\tb", "c\td", "```"].join(
      "\r\n",
    );
    const markdown = NotionClipboard.markdownOf({
      types: ["text/html"],
      html: notionHtml("<p>Tools</p><table><tr><td>Tool</td><td>Owner</td></tr></table>"),
      text,
    });
    expect(markdown?.split("\n")).toEqual([
      "Tools",
      "",
      "",
      "| Tool | Owner |",
      "| --- | --- |",
      "| Slack | Kim |",
      "| Jira | Park \\| Lee |",
      "",
      "",
      "```",
      "a\tb",
      "c\td",
      "```",
    ]);
  });
});
