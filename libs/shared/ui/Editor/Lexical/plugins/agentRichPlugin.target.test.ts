import { describe, expect, it } from "bun:test";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  createEditor,
  type LexicalEditor,
} from "lexical";

import { $richBlockWords, $spliceRichBlocks, type RichBlockOp } from "./agentRichPlugin.command";
import { $richTargetIndex, $richTargetOf } from "./agentRichPlugin.target";

const run = (editor: LexicalEditor, fn: () => void) => {
  editor.update(fn, { discrete: true });
};
const $paragraphOf = (text: string) => $createParagraphNode().append($createTextNode(text));
const editorOf = (...texts: string[]) => {
  const editor = createEditor({
    namespace: "akan-test",
    onError: (error) => {
      throw error;
    },
  });
  run(editor, () => {
    $getRoot()
      .clear()
      .append(...texts.map($paragraphOf));
  });
  return editor;
};
const targetOf = (editor: LexicalEditor, op: RichBlockOp, index: number, to = index, words: string | null = null) =>
  editor.getEditorState().read(() => $richTargetOf(op, index, to, words));
const indexOf = (editor: LexicalEditor, target: ReturnType<typeof targetOf>) =>
  editor.getEditorState().read(() => $richTargetIndex(target));
const type = (editor: LexicalEditor, index: number, text: string) => {
  run(editor, () => {
    const block = $getRoot().getChildAtIndex(index);
    if ($isElementNode(block)) block.append($createTextNode(text));
  });
};
const addBefore = (editor: LexicalEditor, index: number, text: string) => {
  run(editor, () => {
    $spliceRichBlocks("insert", index, [$paragraphOf(text)]);
  });
};
const remove = (editor: LexicalEditor, index: number) => {
  run(editor, () => {
    $spliceRichBlocks("remove", index, []);
  });
};

describe("$richTargetIndex", () => {
  it("answers the same place while nobody touched the blocks", () => {
    const editor = editorOf("one", "two", "three");
    expect(indexOf(editor, targetOf(editor, "remove", 1))).toBe(1);
    expect(indexOf(editor, targetOf(editor, "replace", 1, 2))).toBe(1);
    expect(indexOf(editor, targetOf(editor, "insert", 3))).toBe(3);
    expect(indexOf(editor, targetOf(editor, "append", 0))).toBe(3);
  });

  it("follows untouched blocks when others come and go or change around them", () => {
    const editor = editorOf("one", "two", "three");
    const target = targetOf(editor, "remove", 2);
    addBefore(editor, 0, "new");
    type(editor, 1, " more");
    expect(indexOf(editor, target)).toBe(3);
    remove(editor, 0);
    remove(editor, 0);
    expect(indexOf(editor, target)).toBe(1);
  });

  it("answers nothing once a person typed in a block of it, or removed one", () => {
    const editor = editorOf("one", "two", "three");
    const typed = targetOf(editor, "replace", 1, 2);
    const removed = targetOf(editor, "remove", 0);
    type(editor, 2, " more");
    expect(indexOf(editor, typed)).toBeNull();
    remove(editor, 0);
    expect(indexOf(editor, removed)).toBeNull();
  });

  it("answers nothing once a new block stands between its blocks", () => {
    const editor = editorOf("one", "two", "three");
    const target = targetOf(editor, "remove", 0, 1);
    addBefore(editor, 1, "new");
    expect(indexOf(editor, target)).toBeNull();
  });

  it("minds a mark on a whole block and not on words that are swapped", () => {
    const editor = editorOf("one two");
    const whole = targetOf(editor, "remove", 0);
    const words = targetOf(editor, "text", 0, 0, "one two");
    run(editor, () => {
      $getRoot().getAllTextNodes()[0]?.toggleFormat("bold");
    });
    expect(indexOf(editor, whole)).toBeNull();
    expect(indexOf(editor, words)).toBe(0);
    type(editor, 0, " three");
    expect(indexOf(editor, words)).toBeNull();
  });

  it("puts an insert beside the neighbour that is left", () => {
    const editor = editorOf("one", "two", "three");
    const target = targetOf(editor, "insert", 1);
    addBefore(editor, 0, "new");
    expect(indexOf(editor, target)).toBe(2);
    remove(editor, 2);
    expect(indexOf(editor, target)).toBe(2);
    remove(editor, 1);
    expect(indexOf(editor, target)).toBeNull();
  });
});

describe("$richBlockWords", () => {
  it("tells where a line ends, which the text itself does not", () => {
    const editor = editorOf();
    run(editor, () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("first"), $createLineBreakNode(), $createTextNode("second")),
        );
    });
    const words = editor.getEditorState().read(() => $richBlockWords(0));
    expect(words.text).toBe("firstsecond");
    expect(words.breaks).toContain(5);
  });
});
