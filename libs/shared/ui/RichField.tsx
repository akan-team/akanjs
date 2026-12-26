"use client";
import { actionTagOf } from "akanjs/store";
import { Field as AkanField } from "akanjs/ui";
import { memo, useMemo } from "react";

import { Editor } from "./Editor";
import type { RichProps } from "./field.type";
import { sliceUploadOf } from "./field.util";

export const RichField = memo(
  ({
    label,
    desc,
    labelClassName,
    className,
    slice,
    value,
    onChange,
    addFile,
    addFilesGql,
    attachments,
    onAttachmentsChange,
    onUploadError,
    uploadPolicy,
    toolbar,
    blockActions,
    slashMenu,
    markdown,
    features,
    placeholder,
    lineHint,
    nullable,
    disabled,
    editorHeight,
    plugins,
    agentName,
    agentBlocks,
    collab,
  }: RichProps) => {
    // No useFieldTool here: it cannot describe an Any field, so AgentRichPlugin publishes this setter as markdown.
    const agentAction = agentName ?? actionTagOf(onChange)?.action ?? null;
    const sliceUpload = useMemo(() => sliceUploadOf(slice), [slice]);
    return (
      <AkanField.Shell
        className={className}
        labelClassName={labelClassName}
        label={label}
        desc={desc}
        nullable={nullable}
        required={!nullable}
      >
        <div className="contents" data-field-rich={label ? "labelled" : ""}>
          <Editor.Rich
            value={value}
            placeholder={placeholder}
            lineHint={lineHint}
            addFilesGql={addFilesGql ?? sliceUpload}
            addFile={addFile}
            attachments={attachments}
            onAttachmentsChange={onAttachmentsChange}
            onUploadError={onUploadError}
            uploadPolicy={uploadPolicy}
            toolbar={toolbar}
            blockActions={blockActions}
            slashMenu={slashMenu}
            markdown={markdown}
            features={features}
            onChange={onChange}
            disabled={disabled}
            className="w-full"
            height={editorHeight}
            plugins={plugins}
            agentName={agentAction}
            agentBlocks={agentBlocks}
            collab={collab}
          />
        </div>
      </AkanField.Shell>
    );
  },
);
