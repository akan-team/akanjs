import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isTextNode,
  $parseSerializedNode,
  type LexicalNode,
  type SerializedElementNode,
  type SerializedLexicalNode,
  type TextNode,
} from "lexical";

import { type RichBlockWords, RichTextFinder, type RichTextFound, type RichTextSpan } from "./richTextFinder";

export const richBlockOps = ["append", "insert", "replace", "remove", "text"] as const;
export type RichBlockOp = (typeof richBlockOps)[number];

/**
 * Splices blocks in at one index, leaving every other block exactly as it was.
 *
 * That untouched-ness is the whole reason block ops sit beside the whole-field write: an edit to block 4
 * never passes block 5 through the converter, so nothing the agent did not touch can change. `nodes` is empty
 * for a remove. Takes nodes rather than markdown so it stays on `lexical` core, where a test can reach it.
 */
export const $spliceRichBlocks = (op: RichBlockOp, index: number, nodes: LexicalNode[], to = index) => {
  const root = $getRoot();
  if (op === "replace" || op === "remove") for (let at = to; at > index; at -= 1) root.getChildAtIndex(at)?.remove();
  const anchor = op === "append" ? null : root.getChildAtIndex(index);
  // An insert at the block count names no block to go before; the guard allows it, and it means the end.
  if (op === "append" || (op === "insert" && !anchor)) root.append(...nodes);
  else if (anchor) {
    for (const node of nodes) anchor.insertBefore(node);
    if (op !== "insert") anchor.remove();
  }
  // A remove that empties the root would leave the caret nowhere to sit.
  if (!root.getChildrenSize()) root.append($createParagraphNode());
};

export const richFindRefusal = (
  found: Exclude<RichTextFound, { span: RichTextSpan }>,
  index: number,
  find: string,
): string => {
  const quoted = `"${find.slice(0, 40)}"`;
  switch (found.problem) {
    case "missing":
      return `Block ${index} does not hold ${quoted}. Read the blocks again.`;
    case "many":
      return `Block ${index} holds ${quoted} ${found.count} times. Give find with the words around the one you mean.`;
    case "inside":
      return `Block ${index} holds ${quoted} only inside "${found.word.slice(0, 40)}". Give find and replaceWith as whole words.`;
  }
};

export interface RichTextEdit {
  start: number;
  end: number;
  replacement: string;
}

const isSpace = (unit: string | undefined) => unit === undefined || /\s/.test(unit);

export const richTextEditOf = (before: string, after: string): RichTextEdit | null => {
  if (before === after) return null;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let tail = 0;
  while (
    tail < before.length - start &&
    tail < after.length - start &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  while (start > 0 && !isSpace(before[start - 1])) start -= 1;
  while (tail > 0 && !isSpace(before[before.length - tail])) tail -= 1;
  return { start, end: before.length - tail, replacement: after.slice(start, after.length - tail) };
};

export const richTextEditIn = (block: RichBlockWords, find: string, replacement: string): RichTextEdit | null => {
  const found = new RichTextFinder(block).find(find);
  if (!("span" in found)) return null;
  const { span } = found;
  const narrowed = richTextEditOf(block.text.slice(span.start, span.end), replacement);
  return narrowed
    ? { start: span.start + narrowed.start, end: span.start + narrowed.end, replacement: narrowed.replacement }
    : { ...span, replacement };
};

export interface RichTextRun {
  nodes: TextNode[];
  start: number;
  end: number;
}

const $textNodesOf = (index: number) => {
  const block = $getRoot().getChildAtIndex(index);
  return $isElementNode(block) ? block.getAllTextNodes() : [];
};

export const $richBlockText = (index: number) =>
  $textNodesOf(index)
    .map((node) => node.getTextContent())
    .join("");

export const $richBlockWords = (index: number): RichBlockWords => {
  const breaks: number[] = [];
  let length = 0;
  const $walk = (node: LexicalNode) => {
    if ($isTextNode(node)) {
      length += node.getTextContentSize();
      return;
    }
    const isBreak = !$isElementNode(node) || !node.isInline();
    if (isBreak) breaks.push(length);
    if ($isElementNode(node)) node.getChildren().forEach($walk);
    if (isBreak) breaks.push(length);
  };
  const block = $getRoot().getChildAtIndex(index);
  if (block) $walk(block);
  return { text: $richBlockText(index), breaks };
};

export const $richTextRun = (index: number, start: number, end: number): RichTextRun | null => {
  const textNodes = $textNodesOf(index);
  const starts: number[] = [];
  let length = 0;
  for (const node of textNodes) {
    starts.push(length);
    length += node.getTextContentSize();
  }
  const nodes = textNodes.filter((node, idx) => {
    const begin = starts[idx] ?? 0;
    const finish = begin + node.getTextContentSize();
    return start === end ? begin <= start && start <= finish : begin < end && finish > start;
  });
  const first = nodes[0];
  const last = nodes.at(-1);
  if (!first || !last) return null;
  const startOf = (node: TextNode) => starts[textNodes.indexOf(node)] ?? 0;
  return {
    nodes: start === end ? [first] : nodes,
    start: start - startOf(first),
    end: end - startOf(start === end ? first : last),
  };
};

export const $replaceRichRange = (index: number, { start, end, replacement }: RichTextEdit) => {
  const run = $richTextRun(index, start, end);
  if (!run) return false;
  const [first, ...rest] = run.nodes;
  const last = rest.at(-1);
  if (!first) return false;
  if (!last) {
    first.spliceText(run.start, run.end - run.start, replacement);
    if (!first.getTextContentSize()) first.remove();
    return true;
  }
  first.spliceText(run.start, first.getTextContentSize() - run.start, replacement);
  last.spliceText(0, run.end, "");
  for (const node of rest.slice(0, -1)) node.remove();
  if (!last.getTextContentSize()) last.remove();
  if (!first.getTextContentSize()) first.remove();
  return true;
};

export const $replaceRichText = (index: number, find: string, replacement: string) => {
  const found = new RichTextFinder($richBlockWords(index)).find(find);
  return "span" in found ? $replaceRichRange(index, { ...found.span, replacement }) : false;
};

const occurrencesOf = (text: string, find: string) => (find ? text.split(find).length - 1 : 0);

//? Plain text nodes only: a code token, a mention or another TextNode subclass is skipped, and so is a match a format boundary splits.
const $plainTextNodesOf = (block: LexicalNode) =>
  $isElementNode(block) ? block.getAllTextNodes().filter((node) => node.isSimpleText()) : [];

export interface RichReplaceHit {
  index: number;
  count: number;
}

export const $richReplaceHits = (find: string): RichReplaceHit[] =>
  $getRoot()
    .getChildren()
    .flatMap((block, index) => {
      const count = $plainTextNodesOf(block).reduce((sum, node) => sum + occurrencesOf(node.getTextContent(), find), 0);
      return count ? [{ index, count }] : [];
    });

export const $richTextCount = (find: string) =>
  $getRoot()
    .getChildren()
    .reduce((sum, _block, index) => sum + occurrencesOf($richBlockText(index), find), 0);

export const $richReplaceRefusal = (find: unknown, replaceWith: unknown): string | true => {
  if (typeof find !== "string" || !find) return `"find" needs the exact text to replace.`;
  if (typeof replaceWith !== "string") return `"replaceWith" needs the text to write, "" to delete it.`;
  if ($richReplaceHits(find).length) return true;
  const quoted = `"${find.slice(0, 40)}"`;
  return $richTextCount(find)
    ? `${quoted} appears only inside code, a mention or words split by formatting, which this skips. Edit those blocks one by one.`
    : `This field does not hold ${quoted}. Read the blocks again.`;
};

export const $replaceRichTextEverywhere = (find: string, replacement: string) => {
  let count = 0;
  for (const block of $getRoot().getChildren())
    for (const node of $plainTextNodesOf(block)) {
      const text = node.getTextContent();
      const found = occurrencesOf(text, find);
      if (!found) continue;
      count += found;
      const next = text.split(find).join(replacement);
      if (next) node.setTextContent(next);
      else node.remove();
    }
  return count;
};

export interface RichBlockSnapshot {
  before: SerializedLexicalNode[];
  anchorKey: string | null;
}

export const $serializedNode = (node: LexicalNode): SerializedLexicalNode =>
  $isElementNode(node)
    ? ({ ...node.exportJSON(), children: node.getChildren().map($serializedNode) } as SerializedElementNode)
    : node.exportJSON();

export const $richSnapshot = (index: number, to: number | null): RichBlockSnapshot => {
  const root = $getRoot();
  const before =
    to === null
      ? []
      : root
          .getChildren()
          .slice(index, to + 1)
          .map($serializedNode);
  return { before, anchorKey: root.getChildAtIndex(index - 1)?.getKey() ?? null };
};

export const $richShapeOf = (keys: readonly string[]) => {
  const nodes = keys.map((key) => $getNodeByKey(key));
  const serialized = nodes.flatMap((node) => (node ? [$serializedNode(node)] : []));
  return serialized.length === keys.length ? JSON.stringify(serialized) : null;
};

export interface RichReplaceWrite {
  snapshot: RichBlockSnapshot;
  keys: string[];
  at: number;
  count: number;
}

export const $replaceRichEverywhere = (find: string, replacement: string): RichReplaceWrite | null => {
  const hits = $richReplaceHits(find);
  const first = hits[0]?.index;
  const last = hits.at(-1)?.index;
  if (first === undefined || last === undefined) return null;
  const snapshot = $richSnapshot(first, last);
  const keys = $getRoot()
    .getChildren()
    .slice(first, last + 1)
    .map((block) => block.getKey());
  return { snapshot, keys, at: first, count: $replaceRichTextEverywhere(find, replacement) };
};

const tagOf = (json: unknown) => (json as { tag?: unknown }).tag;

const $isSameShell = (node: LexicalNode, json: SerializedLexicalNode | undefined) =>
  $isElementNode(node) &&
  json?.type === node.getType() &&
  tagOf(json) === tagOf(node.exportJSON()) &&
  Array.isArray((json as SerializedElementNode).children);

//? A block of the same kind gets its children back in place, so it keeps its key and a second edit to it undoes after the first.
export const $restoreRichBlocks = ({ before, anchorKey }: RichBlockSnapshot, keys: readonly string[]) => {
  const nodes = keys.flatMap((key) => {
    const node = $getNodeByKey(key);
    return node ? [node] : [];
  });
  if (nodes.length !== keys.length) return false;
  if (nodes.length === before.length && nodes.every((node, idx) => $isSameShell(node, before[idx]))) {
    nodes.forEach((node, idx) => {
      const children = (before[idx] as SerializedElementNode).children.map((child) => $parseSerializedNode(child));
      if ($isElementNode(node)) node.splice(0, node.getChildrenSize(), children);
    });
    return true;
  }
  const anchor = anchorKey ? $getNodeByKey(anchorKey) : null;
  const [first] = nodes;
  if (!first && anchorKey && !anchor) return false;
  const restored = before.map((json) => $parseSerializedNode(json));
  if (first) for (const node of restored) first.insertBefore(node);
  else if (anchor) for (const node of [...restored].reverse()) anchor.insertAfter(node);
  else $getRoot().splice(0, 0, restored);
  for (const node of nodes) node.remove();
  if (!$getRoot().getChildrenSize()) $getRoot().append($createParagraphNode());
  return true;
};
