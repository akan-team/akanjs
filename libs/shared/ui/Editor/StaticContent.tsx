import { RichNode, type RichNodeLike } from "@libs/shared/common";
import { cn } from "akanjs/client";
import type { ReactNode } from "react";

import { ContentHtml, type ContentStandIns } from "./contentHtml.util";
import { RichContent } from "./index_";
import { toSerializedEditorState } from "./Lexical/softGuard";

export interface ContentBlocks {
  [type: string]: (node: RichNodeLike) => ReactNode;
}

interface StaticContentProps {
  className?: string;
  content: unknown;
  disableHref?: boolean;
  /** What a plugin's node reads as here, where no plugin is mounted — see `ContentHtml.resolve`. */
  standIns?: ContentStandIns;
  blocks?: ContentBlocks;
}

/**
 * A stored document rendered on the server, falling back to the client editor for anything
 * `ContentHtml` cannot draw. Every read-only render used to go through `RichContent`, which is a
 * `lazy()` behind a `"use client"` boundary — so a page a reader never edits still shipped the whole
 * editor and built its markup in the browser.
 */
export const StaticContent = ({ className, content, disableHref, standIns, blocks = {} }: StaticContentProps) => {
  const state = toSerializedEditorState(content);
  const children: unknown[] = state?.root.children ?? [];
  const blockOf = (node: unknown) =>
    RichNode.isNode(node) && node.type && Object.hasOwn(blocks, node.type) ? blocks[node.type] : undefined;
  if (!state || !children.some(blockOf))
    return <Run className={className} content={state} disableHref={disableHref} standIns={standIns} />;
  const parts: ReactNode[] = [];
  let run: unknown[] = [];
  const flush = () => {
    if (!run.length) return;
    const part = { ...state, root: { ...state.root, children: run } };
    parts.push(<Run key={parts.length} content={part} disableHref={disableHref} standIns={standIns} isPart />);
    run = [];
  };
  for (const child of children) {
    const draw = blockOf(child);
    if (!draw) run.push(child);
    else {
      flush();
      parts.push(
        <div key={parts.length} className="whitespace-normal">
          {draw(child as RichNodeLike)}
        </div>,
      );
    }
  }
  flush();
  return <div className={cn(Run.frameClass, className)}>{parts}</div>;
};

interface RunProps {
  className?: string;
  content: unknown;
  disableHref?: boolean;
  standIns?: ContentStandIns;
  isPart?: boolean;
}
const Run = ({ className, content, disableHref, standIns, isPart }: RunProps) => {
  const state = ContentHtml.resolve(content, standIns);
  const html = state ? ContentHtml.render(state, { disableHref }) : "";
  if (html === null) return <RichContent className={className} content={state} disableHref={disableHref} />;
  return (
    <div
      className={isPart ? "contents" : cn(Run.frameClass, className)}
      // eslint-disable-next-line react/no-danger -- ContentHtml builds this string itself from a fixed node whitelist, escaping every text and checking every url scheme, and returns null for anything else — no stored markup reaches the browser through here
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
// Lexical's own root keeps runs of spaces and breaks long words; the server render has to match it.
Run.frameClass = "akan-editor akan-editor-readonly relative w-full whitespace-pre-wrap break-words";
