import { $getNodeByKey, $getRoot, type LexicalEditor } from "lexical";

import { WROTE_AGENT_EDIT_COMMAND } from "../agentProposal";
import { $restoreRichBlocks, $richShapeOf, type RichBlockSnapshot } from "./agentRichPlugin.command";
import { richTargetRangeOf } from "./agentRichPlugin.range";
import type { RichTextSpan } from "./richTextFinder";

export const richChangedRefusal = "The blocks changed since this edit was made. Read them again.";

export interface RichWrite {
  snapshot: RichBlockSnapshot;
  keys: string[];
  at: number;
  span: RichTextSpan | null;
}

const wroteRangeOf =
  (editor: LexicalEditor, { keys, at, span }: RichWrite) =>
  () => {
    const where = editor.getEditorState().read(() => {
      const root = $getRoot();
      const indexOf = (key: string | undefined) => (key ? ($getNodeByKey(key)?.getIndexWithinParent() ?? -1) : -1);
      const first = indexOf(keys[0]);
      const last = indexOf(keys.at(-1));
      const nearest = Math.min(at, root.getChildrenSize() - 1);
      return first < 0 || last < 0 ? { first: nearest, last: nearest } : { first, last };
    });
    return richTargetRangeOf(editor, span ? "text" : "replace", where.first, where.last, span);
  };

export const announceRichWrite = (
  editor: LexicalEditor,
  commit: (mutate: () => void) => Promise<void>,
  write: RichWrite,
) => {
  const { snapshot, keys } = write;
  const shape = editor.getEditorState().read(() => $richShapeOf(keys));
  editor.dispatchCommand(WROTE_AGENT_EDIT_COMMAND, {
    targetRange: wroteRangeOf(editor, write),
    undo: async () => {
      if (editor.getEditorState().read(() => $richShapeOf(keys)) !== shape) return richChangedRefusal;
      let isRestored = false;
      await commit(() => {
        isRestored = $restoreRichBlocks(snapshot, keys);
      });
      return isRestored ? null : richChangedRefusal;
    },
  });
};
