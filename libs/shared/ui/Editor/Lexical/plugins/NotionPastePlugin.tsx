"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { COMMAND_PRIORITY_HIGH, PASTE_COMMAND, type PasteCommandType } from "lexical";
import { useEffect } from "react";

import type { EditorFeature } from "../feature";
import { FeatureFilter } from "../featureFilter";
import { $pasteNotion } from "./notionPastePlugin.command";

interface NotionPastePluginProps {
  features: readonly EditorFeature[];
}

export const NotionPastePlugin = ({ features }: NotionPastePluginProps) => {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const allowance = FeatureFilter.allowanceOf(features);
    return editor.registerCommand(
      PASTE_COMMAND,
      (event: PasteCommandType) => {
        const data = event instanceof ClipboardEvent ? event.clipboardData : null;
        if (!data) return false;
        const clipboard = { types: [...data.types], html: data.getData("text/html"), text: data.getData("text/plain") };
        if (!$pasteNotion(clipboard, allowance)) return false;
        event.preventDefault();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor, features]);
  return null;
};
