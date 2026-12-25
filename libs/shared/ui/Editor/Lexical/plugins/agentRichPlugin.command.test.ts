import { describe, expect, it } from "bun:test";
import {
  $createTableCellNode,
  $createTableNode,
  $createTableNodeWithDimensions,
  $createTableRowNode,
  TableCellNode,
  TableNode,
  TableRowNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import {
  $replaceRichEverywhere,
  $replaceRichRange,
  $replaceRichText,
  $restoreRichBlocks,
  $richBlockText,
  $richBlockWords,
  $richReplaceRefusal,
  $richShapeOf,
  $richSnapshot,
  $richTextCount,
  $spliceRichBlocks,
  type RichBlockOp,
  type RichBlockSnapshot,
  richFindRefusal,
  type RichReplaceWrite,
  richTextEditIn,
  richTextEditOf,
} from "./agentRichPlugin.command";
import { richBlocksOf } from "./agentRichPlugin.util";
import { RichTextFinder } from "./richTextFinder";

// `lexical` core plus `@lexical/table` only. The plugin's own markdown conversion cannot be reached from a
// test: `akanTransformers` imports MermaidNode, which reaches `@libs/util/ui` and builds the util store,
// which demands AKAN_PUBLIC_* at import time — which is why the splice takes nodes rather than markdown.
const makeEditor = () =>
  createEditor({
    namespace: "akan-test",
    nodes: [TableNode, TableRowNode, TableCellNode],
    onError: (error) => {
      throw error;
    },
  });

const run = (editor: LexicalEditor, fn: () => void) => {
  editor.update(fn, { discrete: true });
};

const seed = (editor: LexicalEditor, texts: string[]) => {
  run(editor, () => {
    const root = $getRoot();
    root.clear();
    for (const text of texts) root.append($createParagraphNode().append($createTextNode(text)));
  });
};

const splice = (editor: LexicalEditor, op: RichBlockOp, index: number, texts: string[] = [], to = index) => {
  run(editor, () => {
    $spliceRichBlocks(
      op,
      index,
      texts.map((text) => $createParagraphNode().append($createTextNode(text)) as LexicalNode),
      to,
    );
  });
};

const blocksOf = (editor: LexicalEditor) => richBlocksOf(editor.getEditorState().toJSON());
const textsOf = (editor: LexicalEditor) => blocksOf(editor).map((block) => block.text);

describe("$spliceRichBlocks", () => {
  it("appends at the end", () => {
    const editor = makeEditor();
    seed(editor, ["one"]);
    splice(editor, "append", 0, ["two"]);
    expect(textsOf(editor)).toEqual(["one", "two"]);
  });

  it("inserts before the named index", () => {
    const editor = makeEditor();
    seed(editor, ["one", "three"]);
    splice(editor, "insert", 1, ["two"]);
    expect(textsOf(editor)).toEqual(["one", "two", "three"]);
  });

  it("inserts at the end when the index is the block count", () => {
    const editor = makeEditor();
    seed(editor, ["one", "two"]);
    splice(editor, "insert", 2, ["three"]);
    expect(textsOf(editor)).toEqual(["one", "two", "three"]);
  });

  it("replaces a run of blocks from index to to with the new ones", () => {
    const editor = makeEditor();
    seed(editor, ["one", "two", "three", "four", "five"]);
    splice(editor, "replace", 1, ["new"], 3);
    expect(textsOf(editor)).toEqual(["one", "new", "five"]);
  });

  it("removes a run of blocks from index to to", () => {
    const editor = makeEditor();
    seed(editor, ["one", "two", "three", "four"]);
    splice(editor, "remove", 1, [], 2);
    expect(textsOf(editor)).toEqual(["one", "four"]);
  });

  it("replaces exactly one block", () => {
    const editor = makeEditor();
    seed(editor, ["one", "wrong", "three"]);
    splice(editor, "replace", 1, ["two"]);
    expect(textsOf(editor)).toEqual(["one", "two", "three"]);
  });

  it("removes exactly one block", () => {
    const editor = makeEditor();
    seed(editor, ["one", "two", "three"]);
    splice(editor, "remove", 1);
    expect(textsOf(editor)).toEqual(["one", "three"]);
  });

  it("keeps several blocks in the order they were given", () => {
    const editor = makeEditor();
    seed(editor, ["tail"]);
    splice(editor, "insert", 0, ["a", "b", "c"]);
    expect(textsOf(editor)).toEqual(["a", "b", "c", "tail"]);
  });

  it("leaves a paragraph behind rather than an empty root", () => {
    const editor = makeEditor();
    seed(editor, ["only"]);
    splice(editor, "remove", 0);
    expect(blocksOf(editor)).toEqual([{ index: 0, type: "paragraph", text: "" }]);
  });

  it("is a no-op on an index that names no block", () => {
    const editor = makeEditor();
    seed(editor, ["one"]);
    splice(editor, "replace", 7, ["two"]);
    expect(textsOf(editor)).toEqual(["one"]);
  });

  // The reason block ops exist at all: exporting the whole field to markdown would flatten this table into
  // one run of cell text, so editing its neighbour must not put it through the converter.
  it("carries a table through an edit to its neighbour, byte for byte", () => {
    const editor = makeEditor();
    run(editor, () => {
      const root = $getRoot();
      root.clear();
      root.append($createParagraphNode().append($createTextNode("caption")));
      root.append($createTableNodeWithDimensions(2, 2));
    });
    const before = JSON.stringify(editor.getEditorState().toJSON().root.children[1]);
    splice(editor, "replace", 0, ["new caption"]);
    const after = editor.getEditorState().toJSON().root.children[1];
    expect(JSON.stringify(after)).toBe(before);
    expect(textsOf(editor)[0]).toBe("new caption");
  });
});

describe("$replaceRichText", () => {
  const seedRuns = (editor: LexicalEditor) => {
    run(editor, () => {
      const root = $getRoot();
      root.clear();
      root.append(
        $createParagraphNode().append(
          $createTextNode("Plain start, "),
          $createTextNode("bold middle").toggleFormat("bold"),
          $createTextNode(" and plain end."),
        ),
        $createParagraphNode().append($createTextNode("second block")),
      );
    });
  };
  const runsOf = (editor: LexicalEditor) =>
    editor.getEditorState().read(() => $getRoot().getChildAtIndex(0)?.getTextContent());
  const boldOf = (editor: LexicalEditor) =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .filter((node) => node.hasFormat("bold"))
        .map((node) => node.getTextContent()),
    );

  it("swaps words inside one text node and keeps the marks around them", () => {
    const editor = makeEditor();
    seedRuns(editor);
    let isDone = false;
    run(editor, () => {
      isDone = $replaceRichText(0, "plain end", "quiet finish");
    });
    expect(isDone).toBe(true);
    expect(runsOf(editor)).toBe("Plain start, bold middle and quiet finish.");
    expect(boldOf(editor)).toEqual(["bold middle"]);
    expect(textsOf(editor)[1]).toBe("second block");
  });

  it("swaps words that cross two text nodes, the first one's format taking the new words", () => {
    const editor = makeEditor();
    seedRuns(editor);
    run(editor, () => {
      $replaceRichText(0, "start, bold", "opening,");
    });
    expect(runsOf(editor)).toBe("Plain opening, middle and plain end.");
    expect(boldOf(editor)).toEqual([" middle"]);
  });

  it("applies a whole-paragraph rewrite as the words that changed, so a mark elsewhere survives", () => {
    const editor = makeEditor();
    seedRuns(editor);
    run(editor, () => {
      const edit = richTextEditOf($richBlockText(0), "Plain start, bold middle and quiet end.");
      if (edit) $replaceRichRange(0, edit);
    });
    expect(runsOf(editor)).toBe("Plain start, bold middle and quiet end.");
    expect(boldOf(editor)).toEqual(["bold middle"]);
  });

  it("leaves the block alone when it does not hold the words", () => {
    const editor = makeEditor();
    seedRuns(editor);
    let isDone = true;
    run(editor, () => {
      isDone = $replaceRichText(0, "second block", "x");
    });
    expect(isDone).toBe(false);
    expect(runsOf(editor)).toBe("Plain start, bold middle and plain end.");
  });
});

describe("richTextEditOf", () => {
  it("narrows a rewrite to the words that changed, widened to whole words", () => {
    const before = "우리는 다음 달 까지 데모를 완성 하고 피드백";
    const edit = richTextEditOf(before, "우리는 다음 달까지 데모를 완성하고 피드백");
    expect(edit && before.slice(edit.start, edit.end)).toBe("달 까지 데모를 완성 하고");
    expect(edit?.replacement).toBe("달까지 데모를 완성하고");
  });

  it("reads an unchanged text as no edit", () => {
    expect(richTextEditOf("same words", "same words")).toBeNull();
  });

  it("takes a deletion at the end as an empty replacement", () => {
    const before = "keep this, drop that";
    const edit = richTextEditOf(before, "keep this,");
    expect(edit && before.slice(edit.start, edit.end)).toBe("this, drop that");
    expect(edit?.replacement).toBe("this,");
  });
});

describe("$restoreRichBlocks", () => {
  const paragraphOf = (text: string) => $createParagraphNode().append($createTextNode(text)) as LexicalNode;
  const boldOf = (editor: LexicalEditor) =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .filter((node) => node.hasFormat("bold"))
        .map((node) => node.getTextContent()),
    );
  const written = (editor: LexicalEditor, index: number, to: number | null, change: () => string[]) => {
    let snapshot: RichBlockSnapshot = { before: [], anchorKey: null };
    let keys: string[] = [];
    run(editor, () => {
      snapshot = $richSnapshot(index, to);
      keys = change();
    });
    const shape = editor.getEditorState().read(() => $richShapeOf(keys));
    return {
      undo: () => {
        if (editor.getEditorState().read(() => $richShapeOf(keys)) !== shape) return false;
        let isRestored = false;
        run(editor, () => {
          isRestored = $restoreRichBlocks(snapshot, keys);
        });
        return isRestored;
      },
    };
  };
  const textEdit = (editor: LexicalEditor, index: number, find: string, replacement: string) =>
    written(editor, index, index, () => {
      const found = new RichTextFinder($richBlockWords(index)).find(find);
      if ("span" in found) $replaceRichRange(index, { ...found.span, replacement });
      return [$getRoot().getChildAtIndex(index)?.getKey() ?? ""];
    });

  it("undoes a words edit inside a block and gives its marks back", () => {
    const editor = makeEditor();
    run(editor, () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode("Plain start, "),
            $createTextNode("bold middle").toggleFormat("bold"),
          ),
          paragraphOf("second"),
        );
    });
    const write = textEdit(editor, 0, "start, bold", "opening,");
    expect(textsOf(editor)[0]).toBe("Plain opening, middle");
    expect(write.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["Plain start, bold middle", "second"]);
    expect(boldOf(editor)).toEqual(["bold middle"]);
  });

  it("undoes two edits to one block in reverse order", () => {
    const editor = makeEditor();
    seed(editor, ["one two three"]);
    const first = textEdit(editor, 0, "two", "2");
    const second = textEdit(editor, 0, "three", "3");
    expect(textsOf(editor)).toEqual(["one 2 3"]);
    expect(second.undo()).toBe(true);
    expect(first.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["one two three"]);
  });

  it("puts back the block a replace by two blocks took", () => {
    const editor = makeEditor();
    seed(editor, ["a", "b", "c"]);
    const write = written(editor, 1, 1, () => {
      const nodes = [paragraphOf("b1"), paragraphOf("b2")];
      $spliceRichBlocks("replace", 1, nodes);
      return nodes.map((node) => node.getKey());
    });
    expect(textsOf(editor)).toEqual(["a", "b1", "b2", "c"]);
    expect(write.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["a", "b", "c"]);
  });

  it("puts a removed block back where it stood, the first one too", () => {
    const editor = makeEditor();
    seed(editor, ["a", "b", "c"]);
    const middle = written(editor, 1, 1, () => {
      $spliceRichBlocks("remove", 1, []);
      return [];
    });
    expect(middle.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["a", "b", "c"]);
    const first = written(editor, 0, 0, () => {
      $spliceRichBlocks("remove", 0, []);
      return [];
    });
    expect(textsOf(editor)).toEqual(["b", "c"]);
    expect(first.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["a", "b", "c"]);
  });

  it("takes an appended block away again", () => {
    const editor = makeEditor();
    seed(editor, ["a"]);
    const write = written(editor, 1, null, () => {
      const nodes = [paragraphOf("z")];
      $spliceRichBlocks("append", 0, nodes);
      return nodes.map((node) => node.getKey());
    });
    expect(textsOf(editor)).toEqual(["a", "z"]);
    expect(write.undo()).toBe(true);
    expect(textsOf(editor)).toEqual(["a"]);
  });

  it("refuses once the written block was typed in", () => {
    const editor = makeEditor();
    seed(editor, ["one two"]);
    const write = textEdit(editor, 0, "two", "2");
    run(editor, () => {
      $getRoot().getAllTextNodes()[0]?.setTextContent("typed over");
    });
    expect(write.undo()).toBe(false);
    expect(textsOf(editor)).toEqual(["typed over"]);
  });
});

describe("$replaceRichEverywhere", () => {
  const boldOf = (editor: LexicalEditor) =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getAllTextNodes()
        .filter((node) => node.hasFormat("bold"))
        .map((node) => node.getTextContent()),
    );
  const replaceAll = (editor: LexicalEditor, find: string, replacement: string) => {
    let written = null as RichReplaceWrite | null;
    run(editor, () => {
      written = $replaceRichEverywhere(find, replacement);
    });
    return written;
  };

  it("replaces every match in every block in one update, keeping marks", () => {
    const editor = makeEditor();
    run(editor, () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("*one* and "), $createTextNode("*two*").toggleFormat("bold")),
          $createParagraphNode().append($createTextNode("untouched")),
          $createParagraphNode().append($createTextNode("*three*")),
        );
    });
    const written = replaceAll(editor, "*", "");
    expect(written?.count).toBe(6);
    expect(written?.at).toBe(0);
    expect(written?.keys.length).toBe(3);
    expect(textsOf(editor)).toEqual(["one and two", "untouched", "three"]);
    expect(boldOf(editor)).toEqual(["two"]);
  });

  it("reaches the cells of a table", () => {
    const editor = makeEditor();
    run(editor, () => {
      const cell = $createTableCellNode().append($createParagraphNode().append($createTextNode("a*b")));
      $getRoot()
        .clear()
        .append($createTableNode().append($createTableRowNode().append(cell)));
    });
    expect(replaceAll(editor, "*", "-")?.count).toBe(1);
    expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toContain("a-b");
  });

  it("skips a match split by formatting and a token node, and counts what it left", () => {
    const editor = makeEditor();
    run(editor, () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("ab"), $createTextNode("cd").toggleFormat("bold")),
          $createParagraphNode().append($createTextNode("bc").setMode("token")),
        );
    });
    expect(editor.getEditorState().read(() => $richReplaceRefusal("bc", "x"))).toContain("appears only inside");
    expect(replaceAll(editor, "bc", "x")).toBeNull();
    expect(editor.getEditorState().read(() => $richTextCount("bc"))).toBe(2);
    expect(textsOf(editor)).toEqual(["abcd", "bc"]);
  });

  it("refuses an empty find and text the field does not hold", () => {
    const editor = makeEditor();
    seed(editor, ["one"]);
    editor.getEditorState().read(() => {
      expect($richReplaceRefusal("", "x")).toContain('"find"');
      expect($richReplaceRefusal("one", null)).toContain('"replaceWith"');
      expect($richReplaceRefusal("two", "x")).toContain("does not hold");
      expect($richReplaceRefusal("one", "")).toBe(true);
    });
  });

  it("is undone whole from its snapshot", () => {
    const editor = makeEditor();
    seed(editor, ["a*", "b", "*c"]);
    const written = replaceAll(editor, "*", "");
    expect(textsOf(editor)).toEqual(["a", "b", "c"]);
    let isRestored = false;
    run(editor, () => {
      if (written) isRestored = $restoreRichBlocks(written.snapshot, written.keys);
    });
    expect(isRestored).toBe(true);
    expect(textsOf(editor)).toEqual(["a*", "b", "*c"]);
  });
});

describe("richTextEditIn", () => {
  it("narrows a rewrite of the found words to the words that changed", () => {
    const text = "이번 분기 목표이며, 다음 달 까지 데모를 완성 하고 피드백을 받습니다.";
    const edit = richTextEditIn({ text, breaks: [] }, "다음 달 까지 데모를 완성 하고", "다음 달까지 데모를 완성하고");
    expect(edit && text.slice(edit.start, edit.end)).toBe("달 까지 데모를 완성 하고");
    expect(edit?.replacement).toBe("달까지 데모를 완성하고");
  });

  it("never widens past the found words", () => {
    const text = "alpha beta gamma";
    const edit = richTextEditIn({ text, breaks: [] }, "beta", "delta");
    expect(edit).toEqual({ start: 6, end: 10, replacement: "delta" });
  });

  it("finds nothing the block does not hold", () => {
    expect(richTextEditIn({ text: "alpha", breaks: [] }, "beta", "x")).toBeNull();
  });
});

describe("richFindRefusal", () => {
  it("says what to give instead", () => {
    expect(richFindRefusal({ problem: "missing" }, 3, "cat")).toContain('Block 3 does not hold "cat"');
    expect(richFindRefusal({ problem: "many", count: 2 }, 3, "cat")).toContain('holds "cat" 2 times');
    expect(richFindRefusal({ problem: "inside", word: "catalog" }, 3, "cat")).toContain('only inside "catalog"');
  });
});
