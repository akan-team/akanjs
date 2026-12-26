import { $getRoot, type LexicalEditor } from "lexical";

import { $richTextRun, type RichBlockOp } from "./agentRichPlugin.command";
import type { RichTextSpan } from "./richTextFinder";

const domPointOf = (editor: LexicalEditor, key: string, offset: number): [Node, number] | null => {
  const element = editor.getElementByKey(key);
  if (!element) return null;
  const text = element.firstChild;
  return text && text.nodeType === Node.TEXT_NODE ? [text, offset] : [element, 0];
};

export const richTargetRangeOf = (
  editor: LexicalEditor,
  op: RichBlockOp,
  index: number,
  to: number,
  span: RichTextSpan | null,
): Range | null =>
  editor.getEditorState().read(() => {
    if (op === "append" || op === "insert") return null;
    const range = document.createRange();
    if (span) {
      const run = $richTextRun(index, span.start, span.end);
      const first = run?.nodes[0];
      const last = run?.nodes.at(-1);
      const start = first && run ? domPointOf(editor, first.getKey(), run.start) : null;
      const end = last && run ? domPointOf(editor, last.getKey(), run.end) : null;
      if (!start || !end) return null;
      range.setStart(...start);
      range.setEnd(...end);
      return range;
    }
    const root = $getRoot();
    const startKey = root.getChildAtIndex(index)?.getKey();
    const endKey = root.getChildAtIndex(to)?.getKey();
    const startElement = startKey ? editor.getElementByKey(startKey) : null;
    const endElement = endKey ? editor.getElementByKey(endKey) : null;
    if (!startElement || !endElement) return null;
    range.setStartBefore(startElement);
    range.setEndAfter(endElement);
    return range;
  });
