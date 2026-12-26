import { RichEditor, RichMarkdownReader, type RichNodeLike } from "@libs/shared/common";
import {
  $createParagraphNode,
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $parseSerializedNode,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

import { type FeatureAllowance, FeatureFilter } from "../featureFilter";
import { recallMention } from "../mentionCache";
import { NotionClipboard, type PastedClipboard } from "./notionPastePlugin.util";

const $nodeOf = (block: RichNodeLike): LexicalNode => {
  try {
    return $parseSerializedNode(block as SerializedLexicalNode);
  } catch {
    const text = RichEditor.extractTextFromContent([block]).trim();
    return text ? $createParagraphNode().append($createTextNode(text)) : $createParagraphNode();
  }
};

const $isInCode = (node: LexicalNode) => {
  for (let current: LexicalNode | null = node; current; current = current.getParent())
    if (current.getType() === "code") return true;
  return false;
};

export const $pasteNotion = (clipboard: PastedClipboard, allowance: FeatureAllowance): boolean => {
  const markdown = NotionClipboard.markdownOf(clipboard);
  const selection = $getSelection();
  if (!markdown || !$isRangeSelection(selection) || $isInCode(selection.anchor.getNode())) return false;
  const blocks = FeatureFilter.blocks(RichMarkdownReader.read(markdown).root.children, allowance, recallMention);
  if (!blocks.length) return false;
  selection.insertNodes(blocks.map($nodeOf));
  return true;
};
