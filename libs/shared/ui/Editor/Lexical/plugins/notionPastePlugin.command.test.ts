import { describe, expect, it } from "bun:test";
import { CodeNode } from "@lexical/code";
import { LinkNode } from "@lexical/link";
import { ListItemNode, ListNode } from "@lexical/list";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
  DecoratorNode,
  type LexicalEditor,
  type SerializedLexicalNode,
} from "lexical";

import type { EditorFeature } from "../feature";
import { FeatureFilter } from "../featureFilter";
import { $pasteNotion } from "./notionPastePlugin.command";
import type { PastedClipboard } from "./notionPastePlugin.util";

interface SerializedImage extends SerializedLexicalNode {
  src: string;
}

// The real ImageNode imports the UI kit, which builds the util store at import time and demands AKAN_PUBLIC_*.
class StubImageNode extends DecoratorNode<null> {
  __src: string;
  static override getType() {
    return "akan-image";
  }
  static override clone(node: StubImageNode) {
    return new StubImageNode(node.__src, node.__key);
  }
  static override importJSON(serialized: SerializedLexicalNode) {
    return new StubImageNode((serialized as SerializedImage).src);
  }
  constructor(src = "", key?: string) {
    super(key);
    this.__src = src;
  }
  override exportJSON(): SerializedImage {
    return { ...super.exportJSON(), src: this.__src };
  }
  override createDOM() {
    return document.createElement("div");
  }
  override updateDOM() {
    return false;
  }
  override isInline(): false {
    return false;
  }
  override decorate() {
    return null;
  }
}

interface Node {
  type?: string;
  text?: string;
  url?: string;
  src?: string;
  tag?: string;
  listType?: string;
  checked?: boolean;
  language?: string;
  children?: Node[];
}

const notionVc = "<!-- notionvc: 3f7c2a8e-1b4d-4c9a-9e21-6d0a5b7f8c13 -->";
const specUrl = "https://www.notion.so/Spec-7a8b9c0d1e2f40d18293a4b5c6d7e8f5";
const imageUrl = "https://prod-files-secure.s3.us-west-2.amazonaws.com/6c1d/diagram.png";

const notionClipboard: PastedClipboard = {
  types: ["text/plain", "text/html", "text/_notion-blocks-v3-production"],
  html: [
    `<meta charset="utf-8">${notionVc}`,
    "<h1>Release plan</h1>",
    `<p>Ship the <strong>import</strong> by Friday. See <a href="${specUrl}">Spec</a>.</p>`,
    "<ul><li>Draft the copy</li><li>Review</li></ul>",
    "<ul><li>Book the room</li><li>Send the invite</li></ul>",
    "<ol><li>Freeze</li><li>Tag</li></ol>",
    "<pre><code>bun run release</code></pre>",
    "<blockquote>Ask before you merge.</blockquote>",
    "<table><tbody><tr><td>Step</td><td>Owner</td></tr><tr><td>Build</td><td>Kim</td></tr></tbody></table>",
    `<img src="${imageUrl}">`,
    notionVc,
  ].join(""),
  text: [
    "# Release plan",
    "",
    `Ship the **import** by Friday. See [Spec](${specUrl}).`,
    "",
    "- Draft the copy",
    "- Review",
    "",
    "- [ ] Book the room",
    "- [x] Send the invite",
    "",
    "1. Freeze",
    "2. Tag",
    "",
    "```bash",
    "bun run release",
    "```",
    "",
    "> Ask before you merge.",
    "",
    "| Step | Owner |",
    "| --- | --- |",
    "| Build | Kim |",
    "",
    `![diagram.png](${imageUrl})`,
  ].join("\n"),
};

const wikiFeatures: EditorFeature[] = (
  ["heading", "quote", "list", "code", "table", "link", "image", "emphasis", "inlineCode"] as const
).map((key) => ({ key }));

const makeEditor = () => {
  const editor = createEditor({
    namespace: "akan-test",
    nodes: [
      HeadingNode,
      QuoteNode,
      ListNode,
      ListItemNode,
      CodeNode,
      LinkNode,
      TableNode,
      TableRowNode,
      TableCellNode,
      StubImageNode,
    ],
    onError: (error) => {
      throw error;
    },
  });
  editor.update(
    () => {
      const paragraph = $createParagraphNode();
      $getRoot().append(paragraph);
      paragraph.select();
    },
    { discrete: true },
  );
  return editor;
};

const paste = (editor: LexicalEditor, clipboard: PastedClipboard, features = wikiFeatures) => {
  let isPasted = false;
  editor.update(
    () => {
      isPasted = $pasteNotion(clipboard, FeatureFilter.allowanceOf(features));
    },
    { discrete: true },
  );
  return isPasted;
};

const blocksOf = (editor: LexicalEditor) =>
  (editor.getEditorState().toJSON().root.children as Node[]).filter(
    (node) => node.type !== "paragraph" || node.children?.length,
  );
const nodesOf = (nodes: Node[] | undefined): Node[] =>
  (nodes ?? []).flatMap((node) => [node, ...nodesOf(node.children)]);

describe("$pasteNotion", () => {
  it("keeps Notion's headings, lists, to-dos, code, quote, table, link and image", () => {
    const editor = makeEditor();
    expect(paste(editor, notionClipboard)).toBe(true);
    const blocks = blocksOf(editor);
    expect(blocks.map(({ type }) => type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "list",
      "code",
      "quote",
      "table",
      "akan-image",
    ]);
    const [heading, paragraph, bullets, todos, numbers, code, , table, image] = blocks;
    expect(heading?.tag).toBe("h1");
    expect(nodesOf(paragraph?.children).find((node) => node.type === "link")?.url).toBe(specUrl);
    expect(bullets?.listType).toBe("bullet");
    expect(todos?.listType).toBe("check");
    expect(todos?.children?.map(({ checked }) => checked)).toEqual([false, true]);
    expect(numbers?.listType).toBe("number");
    expect(code?.language).toBe("bash");
    expect(
      nodesOf(code?.children)
        .map(({ text }) => text ?? "")
        .join(""),
    ).toBe("bun run release");
    expect(table?.children).toHaveLength(2);
    expect(image?.src).toBe(imageUrl);
  });

  it("brings the paste down to the field's features", () => {
    const editor = makeEditor();
    expect(
      paste(
        editor,
        notionClipboard,
        (["list", "link"] as const).map((key) => ({ key })),
      ),
    ).toBe(true);
    const types = new Set(nodesOf(blocksOf(editor)).map(({ type }) => type));
    expect(types.has("list")).toBe(true);
    for (const type of ["heading", "code", "quote", "table", "akan-image"]) expect(types.has(type)).toBe(false);
  });

  it("turns a table Notion copied as tab-separated rows into a table", () => {
    const editor = makeEditor();
    const clipboard = {
      types: ["text/plain", "text/html"],
      html: `${notionVc}<table><tr><td>Tool</td><td>Owner</td></tr><tr><td>Slack</td><td>Kim</td></tr></table>`,
      text: "Tool\tOwner\nSlack\tKim",
    };
    expect(paste(editor, clipboard)).toBe(true);
    const [table] = blocksOf(editor);
    expect(table?.type).toBe("table");
    expect(nodesOf(table?.children).filter((node) => node.type === "tablecell")).toHaveLength(4);
  });

  it("leaves a paste from anywhere else, and a paste into a code block, to the editor's own handling", () => {
    const editor = makeEditor();
    const docs = {
      types: ["text/plain", "text/html"],
      html: '<meta charset="utf-8"><b id="docs-internal-guid-4b1c"><h1>Release plan</h1></b>',
      text: "# Release plan\n\n- Draft the copy",
    };
    expect(paste(editor, docs)).toBe(false);
    expect(blocksOf(editor)).toEqual([]);

    editor.update(
      () => {
        const code = new CodeNode("ts");
        const text = $createTextNode("const a = 1;");
        $getRoot().clear().append(code.append(text));
        text.select();
      },
      { discrete: true },
    );
    expect(paste(editor, notionClipboard)).toBe(false);
    expect(blocksOf(editor).map(({ type }) => type)).toEqual(["code"]);
  });
});
