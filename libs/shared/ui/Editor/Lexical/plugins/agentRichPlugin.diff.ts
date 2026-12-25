import { RichMarkdownReader } from "@libs/shared/common";
import { $getRoot } from "lexical";

import { $richBlockWords, type RichTextEdit, richTextEditOf } from "./agentRichPlugin.command";
import type { RichBlockWords } from "./richTextFinder";

export interface RichBlockShape extends RichBlockWords {
  type: string;
  tag: string | null;
}

export const $richBlockShape = (index: number): RichBlockShape | null => {
  const node = $getRoot().getChildAtIndex(index);
  if (!node) return null;
  const tag = (node.exportJSON() as { tag?: unknown }).tag;
  return { type: node.getType(), tag: typeof tag === "string" ? tag : null, ...$richBlockWords(index) };
};

//? A one-block rewrite in plain words goes in as the words that changed: the listing it was written from shows no marks, so a whole-block write would drop the block's bold, links and mentions.
const plainBlockOf = (markdown: string) => {
  const blocks = RichMarkdownReader.read(markdown).root.children as {
    type?: string;
    tag?: string;
    children?: unknown;
  }[];
  const [block] = blocks;
  if (blocks.length !== 1 || !block || (block.type !== "paragraph" && block.type !== "heading")) return null;
  const runs = (Array.isArray(block.children) ? block.children : []) as {
    type?: string;
    format?: number;
    style?: string;
    text?: string;
  }[];
  if (!runs.every((run) => run.type === "text" && !run.format && !run.style)) return null;
  return { type: block.type, tag: block.tag ?? null, text: runs.map((run) => run.text ?? "").join("") };
};

export const richBlockDiffOf = (before: RichBlockShape, markdown: string | null | undefined): RichTextEdit | null => {
  const after = plainBlockOf(markdown ?? "");
  return after && after.type === before.type && after.tag === before.tag
    ? richTextEditOf(before.text, after.text)
    : null;
};
