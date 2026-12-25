import {
  $createParagraphNode,
  $createRangeSelection,
  $getRoot,
  $isParagraphNode,
  $setSelection,
  type LexicalEditor,
} from "lexical";

interface CaretPositionDocument {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
}

// Firefox only has the standard `caretPositionFromPoint`; Safari only the older `caretRangeFromPoint`.
const rangeAtPoint = (x: number, y: number): Range | null => {
  const doc: CaretPositionDocument = document;
  const position = doc.caretPositionFromPoint?.(x, y);
  if (!position) return doc.caretRangeFromPoint?.(x, y) ?? null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
};

export const $selectAtPoint = (editor: LexicalEditor, x: number, y: number) => {
  const root = editor.getRootElement();
  const range = root ? rangeAtPoint(x, y) : null;
  if (!range || !root?.contains(range.startContainer)) return false;
  const selection = $createRangeSelection();
  selection.applyDOMRange(range);
  $setSelection(selection);
  return true;
};

export const $selectAtPointOrEnd = (editor: LexicalEditor, x: number, y: number) => {
  if (!$selectAtPoint(editor, x, y)) $getRoot().selectEnd();
};

const isBelowContent = (editor: LexicalEditor, y: number) => {
  const last = editor.getRootElement()?.lastElementChild;
  return !!last && y > last.getBoundingClientRect().bottom;
};

export const $selectLineAtPointOrEnd = (editor: LexicalEditor, x: number, y: number) => {
  if (!isBelowContent(editor, y) && $selectAtPoint(editor, x, y)) return;
  const last = $getRoot().getLastChild();
  if ($isParagraphNode(last) && last.isEmpty()) {
    last.select();
    return;
  }
  const line = $createParagraphNode();
  $getRoot().append(line);
  line.select();
};
