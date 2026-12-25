import type { cnst } from "@libs/shared/client";
import { RichEditor } from "@libs/shared/common";

/** Recursively collects `fileId`s from file-backed media nodes in a serialized state. */
export const collectAttachmentIds = (serializedState: unknown): string[] => RichEditor.fileIdsOf(serializedState);

/** Filters `attachments` down to those still referenced by the serialized state. */
export const reconcileAttachments = (serializedState: unknown, attachments: cnst.File[] = []): cnst.File[] => {
  const ids = new Set(collectAttachmentIds(serializedState));
  return attachments.filter((attachment) => ids.has(attachment.id));
};
