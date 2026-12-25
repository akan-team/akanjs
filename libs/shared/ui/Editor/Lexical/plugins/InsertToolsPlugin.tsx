"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useEffect, useRef } from "react";
import { insertExcalidraw, insertUploaded } from "../media";
import { useEditorUpload } from "../UploadContext";
import { openFilePicker } from "./slashMenuPlugin.util";

export interface EditorInsertTools {
  pickImage: (() => void) | null;
  draw: () => void;
}

interface InsertToolsPluginProps {
  onTools: (tools: EditorInsertTools | null) => void;
}
export const InsertToolsPlugin = ({ onTools }: InsertToolsPluginProps) => {
  const [editor] = useLexicalComposerContext();
  const upload = useEditorUpload();
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const canUpload = upload.canUpload;
  useEffect(() => {
    onTools({
      pickImage: canUpload
        ? () => openFilePicker("image/*", (file) => void insertUploaded(editor, uploadRef.current, file, "image"))
        : null,
      draw: () => insertExcalidraw(editor, {}),
    });
    return () => onTools(null);
  }, [editor, canUpload]);
  return null;
};
