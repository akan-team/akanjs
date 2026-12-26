"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import { Err } from "@libs/shared/client";
import { COMMAND_PRIORITY_LOW, DRAGOVER_COMMAND, DROP_COMMAND, PASTE_COMMAND } from "lexical";
import { useEffect } from "react";

import { $selectAtPoint } from "../dropPoint";
import type { EditorFeatureKey } from "../feature";
import { insertUploaded, uploadKindOf } from "../media";
import { useEditorUpload } from "../UploadContext";

interface UploadPluginProps {
  features: ReadonlySet<EditorFeatureKey>;
}

/**
 * Uploads files dropped onto or pasted into the editor and inserts the matching media node — each
 * kind only where the field's `features` offer it, so a field without files never grows one from a drop.
 */
export const UploadPlugin = ({ features }: UploadPluginProps) => {
  const [editor] = useLexicalComposerContext();
  const upload = useEditorUpload();

  useEffect(() => {
    if (!upload.canUpload) return;

    const uploadAndInsert = async (files: File[]) => {
      for (const file of files) {
        const kind = uploadKindOf(file);
        if (features.has(kind)) await insertUploaded(editor, upload, file, kind);
        else upload.onError(new Err("shared.error.fileTypeNotAllowed", { fileType: file.type || file.name }));
      }
    };

    return mergeRegister(
      editor.registerCommand(
        DRAGOVER_COMMAND,
        (event: DragEvent) => {
          if (event.dataTransfer?.types.includes("Files")) {
            event.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        DROP_COMMAND,
        (event: DragEvent) => {
          const files = event.dataTransfer?.files;
          if (!files?.length) return false;
          event.preventDefault();
          // The node lands at the caret once its upload finishes, so the caret moves to the drop point now.
          $selectAtPoint(editor, event.clientX, event.clientY);
          void uploadAndInsert([...files]);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const files = "clipboardData" in event ? [...(event.clipboardData?.files ?? [])] : [];
          if (!files.length) return false;
          event.preventDefault();
          void uploadAndInsert(files);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [editor, upload, features]);

  return null;
};
