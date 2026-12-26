import { msg } from "@libs/shared/client";

/** Says why an upload failed, in the words of the error it was refused with if it has any. */
export const showUploadError = (error: unknown) => {
  const { error: key, data } = error as { error?: unknown; data?: Record<string, unknown> };
  if (typeof key === "string") msg.error(key as Parameters<typeof msg.error>[0], { data });
  else msg.error("shared.error.fileUploadFailed", { data });
};
