import { $insertNodeToNearestRoot } from "@lexical/utils";
import { $getSelection, $isRangeSelection, $isTextNode, type LexicalEditor } from "lexical";

import type { DroppedFile, EditorDropSource } from "../drop.type";
import { $selectAtPointOrEnd, $selectLineAtPointOrEnd } from "../dropPoint";
import type { LinkedMention } from "../mention.type";
import { $createFileNode } from "../nodes/fileNode.util";
import { $createImageNode } from "../nodes/imageNode.util";
import { $insertMention } from "../nodes/mentionNode.util";
import { $createVideoNode } from "../nodes/videoNode.util";

const kindOfName = { image: /\.(png|jpe?g|gif|webp|avif|svg)$/i, video: /\.(mp4|m4v|webm|mov|ogv)$/i } as const;

const $spaceAfterWord = () => {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return;
  const node = selection.anchor.getNode();
  const before = $isTextNode(node) ? node.getTextContent().slice(0, selection.anchor.offset) : "";
  if (before && !/\s$/.test(before)) selection.insertText(" ");
};

export const $dropMentions = (editor: LexicalEditor, mentions: readonly LinkedMention[], x: number, y: number) => {
  $selectLineAtPointOrEnd(editor, x, y);
  $spaceAfterWord();
  for (const mention of mentions) $insertMention(mention);
};

const nodeOf = ({ name, src }: DroppedFile, kinds: EditorDropSource["fileKinds"]) => {
  if (kinds.includes("image") && kindOfName.image.test(name)) return $createImageNode({ src, alt: name });
  if (kinds.includes("video") && kindOfName.video.test(name)) return $createVideoNode({ src });
  if (kinds.includes("file")) return $createFileNode({ src, name, format: name.split(".").pop() });
  return null;
};

export const $dropFiles = (
  editor: LexicalEditor,
  files: readonly DroppedFile[],
  kinds: EditorDropSource["fileKinds"],
  x: number,
  y: number,
) => {
  $selectAtPointOrEnd(editor, x, y);
  for (const file of files) {
    const node = nodeOf(file, kinds);
    if (node) $insertNodeToNearestRoot(node);
  }
};
