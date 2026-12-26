"use client";
import { $isListNode, ListNode, REMOVE_LIST_COMMAND } from "@lexical/list";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $isHeadingNode } from "@lexical/rich-text";
import { $getNearestNodeOfType } from "@lexical/utils";
import { usePage } from "@libs/shared/client";
import { cn } from "akanjs/client";
import { $getSelection, $isRangeSelection, FORMAT_TEXT_COMMAND, type TextFormatType } from "lexical";
import { type ReactNode, useEffect, useState } from "react";
import {
  BiBold,
  BiCode,
  BiHeading,
  BiImage,
  BiItalic,
  BiListCheck,
  BiListOl,
  BiListUl,
  BiPaperclip,
  BiStrikethrough,
} from "react-icons/bi";
import { formatBulletList, formatCheckList, formatHeading, formatNumberedList, formatParagraph } from "../blocks";
import type { EditorFeatureKey } from "../feature";
import { insertUploaded } from "../media";
import { formatFeatures } from "../textFormat";
import { useEditorUpload } from "../UploadContext";
import { openFilePicker } from "./slashMenuPlugin.util";

type BlockKind = "paragraph" | "heading" | "bullet" | "number" | "check";
interface BarState {
  formats: Set<TextFormatType>;
  block: BlockKind;
}
const markIcons = { bold: BiBold, italic: BiItalic, strikethrough: BiStrikethrough, code: BiCode } as const;
const markTitles = {
  bold: "shared.editor-bold",
  italic: "shared.editor-italic",
  strikethrough: "shared.editor-strike",
  code: "shared.editor-inlineCode",
} as const;
const listCommands = { bullet: formatBulletList, number: formatNumberedList, check: formatCheckList } as const;

const blockOf = (): BlockKind => {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return "paragraph";
  const anchor = selection.anchor.getNode();
  const list = $getNearestNodeOfType(anchor, ListNode);
  if ($isListNode(list)) return list.getListType();
  const top = anchor.getTopLevelElement();
  return $isHeadingNode(top) ? "heading" : "paragraph";
};

interface BarButtonProps {
  title: string;
  isOn?: boolean;
  onPress: () => void;
  children: ReactNode;
}
const BarButton = ({ title, isOn = false, onPress, children }: BarButtonProps) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    aria-pressed={isOn}
    className={cn(
      "flex size-8 shrink-0 items-center justify-center rounded-field text-base text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
      isOn && "bg-muted text-foreground",
    )}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onPress}
  >
    {children}
  </button>
);

//* Renders hidden: an app's stylesheet shows it where a rich field sits among form fields and would read as a text box.
export const FormatBarPlugin = ({
  features,
  hasSlashHint,
}: {
  features: ReadonlySet<EditorFeatureKey>;
  hasSlashHint: boolean;
}) => {
  const [editor] = useLexicalComposerContext();
  const { l } = usePage();
  const upload = useEditorUpload();
  const [state, setState] = useState<BarState>({ formats: new Set(), block: "paragraph" });
  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const selection = $getSelection();
          const formats = new Set<TextFormatType>();
          if ($isRangeSelection(selection))
            for (const format of Object.keys(markIcons) as (keyof typeof markIcons)[])
              if (selection.hasFormat(format)) formats.add(format);
          setState({ formats, block: blockOf() });
        }),
      ),
    [editor],
  );
  const marks = (Object.keys(markIcons) as (keyof typeof markIcons)[]).filter((format) =>
    features.has(formatFeatures[format]),
  );
  const toggleList = (kind: keyof typeof listCommands) =>
    state.block === kind ? editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined) : listCommands[kind](editor);
  const pick = (accept: string, kind: "image" | "file") =>
    openFilePicker(accept, (file) => void insertUploaded(editor, upload, file, kind));
  const canImage = upload.canUpload && features.has("image");
  const canFile = upload.canUpload && features.has("file");
  const hasBlocks = features.has("heading") || features.has("list");
  if (!marks.length && !hasBlocks && !canImage && !canFile) return null;
  return (
    <div
      data-editor-bar
      role="toolbar"
      aria-label={l("shared.editor-formatBar")}
      className="hidden items-center gap-0.5 overflow-x-auto border-t border-border px-1.5 py-1"
    >
      {marks.map((format) => {
        const Icon = markIcons[format];
        return (
          <BarButton
            key={format}
            title={l(markTitles[format])}
            isOn={state.formats.has(format)}
            onPress={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)}
          >
            <Icon />
          </BarButton>
        );
      })}
      {hasBlocks && marks.length ? <span className="mx-1 h-4 w-px shrink-0 bg-border" /> : null}
      {features.has("heading") ? (
        <BarButton
          title={l("shared.editor-heading2")}
          isOn={state.block === "heading"}
          onPress={() => (state.block === "heading" ? formatParagraph(editor) : formatHeading(editor, "h2"))}
        >
          <BiHeading />
        </BarButton>
      ) : null}
      {features.has("list") ? (
        <>
          <BarButton
            title={l("shared.editor-bulletedList")}
            isOn={state.block === "bullet"}
            onPress={() => toggleList("bullet")}
          >
            <BiListUl />
          </BarButton>
          <BarButton
            title={l("shared.editor-numberedList")}
            isOn={state.block === "number"}
            onPress={() => toggleList("number")}
          >
            <BiListOl />
          </BarButton>
          <BarButton
            title={l("shared.editor-todoList")}
            isOn={state.block === "check"}
            onPress={() => toggleList("check")}
          >
            <BiListCheck />
          </BarButton>
        </>
      ) : null}
      {canImage || canFile ? <span className="mx-1 h-4 w-px shrink-0 bg-border" /> : null}
      {canImage ? (
        <BarButton title={l("shared.editor-image")} onPress={() => pick("image/*", "image")}>
          <BiImage />
        </BarButton>
      ) : null}
      {canFile ? (
        <BarButton title={l("shared.editor-file")} onPress={() => pick(upload.policy.accept, "file")}>
          <BiPaperclip />
        </BarButton>
      ) : null}
      {hasSlashHint ? (
        <span className="ml-auto hidden shrink-0 pr-1.5 pl-3 text-xs text-muted-foreground sm:inline">
          {l("shared.editor-slashHint")}
        </span>
      ) : null}
    </div>
  );
};
