"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import { COMMAND_PRIORITY_HIGH, DRAGOVER_COMMAND, DROP_COMMAND } from "lexical";
import { useEffect } from "react";

import type { EditorDropSource } from "../drop.type";
import { $dropFiles, $dropMentions } from "./dropPlugin.command";

interface DropPluginProps {
  source: EditorDropSource;
}
export const DropPlugin = ({ source }: DropPluginProps) => {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          DRAGOVER_COMMAND,
          (event) => {
            if (!editor.isEditable() || !event.dataTransfer || !source.takes(event.dataTransfer)) return false;
            event.preventDefault();
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerCommand(
          DROP_COMMAND,
          (event) => {
            if (!editor.isEditable() || !event.dataTransfer || !source.takes(event.dataTransfer)) return false;
            event.preventDefault();
            const { mentions, files } = source.read(event.dataTransfer);
            if (mentions?.length) $dropMentions(editor, mentions, event.clientX, event.clientY);
            if (files?.length) $dropFiles(editor, files, source.fileKinds, event.clientX, event.clientY);
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerRootListener((root, previous) => {
          for (const attr of source.rootAttrs) {
            previous?.removeAttribute(attr);
            root?.setAttribute(attr, "");
          }
        }),
      ),
    [editor, source],
  );
  return null;
};
