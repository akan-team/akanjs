import { RichContentShape } from "@libs/shared/common";
import { $getRoot, type SerializedLexicalNode } from "lexical";

import { $richBlockText, $serializedNode, type RichBlockOp } from "./agentRichPlugin.command";

/** The blocks an edit was made for, held by key so that they are found again wherever they stand. */
export interface RichTarget {
  op: RichBlockOp;
  keys: string[];
  blocks: SerializedLexicalNode[];
  /** The block's text, for an edit that swaps words in it: a mark put on them since is no reason to refuse. */
  words: string | null;
  previousKey: string | null;
  nextKey: string | null;
}

export const $richTargetOf = (op: RichBlockOp, index: number, to: number, words: string | null = null): RichTarget => {
  const root = $getRoot();
  const nodes = op === "append" || op === "insert" ? [] : root.getChildren().slice(index, to + 1);
  return {
    op,
    keys: nodes.map((node) => node.getKey()),
    blocks: nodes.map($serializedNode),
    words,
    previousKey: root.getChildAtIndex(index - 1)?.getKey() ?? null,
    nextKey: root.getChildAtIndex(index)?.getKey() ?? null,
  };
};

/** Where an edit goes now, or null once its blocks changed, came apart or went. */
export const $richTargetIndex = ({ op, keys, blocks, words, previousKey, nextKey }: RichTarget): number | null => {
  const root = $getRoot();
  const standing = root.getChildrenKeys();
  if (op === "append") return standing.length;
  if (op === "insert") {
    const next = nextKey ? standing.indexOf(nextKey) : -1;
    const previous = previousKey ? standing.indexOf(previousKey) : -1;
    return next >= 0 ? next : previous >= 0 ? previous + 1 : null;
  }
  const at = keys[0] ? standing.indexOf(keys[0]) : -1;
  if (at < 0 || !keys.every((key, idx) => standing[at + idx] === key)) return null;
  if (words !== null) return $richBlockText(at) === words ? at : null;
  const now = root
    .getChildren()
    .slice(at, at + keys.length)
    .map($serializedNode);
  return RichContentShape.same(blocks, now) ? at : null;
};
