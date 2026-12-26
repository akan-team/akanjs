import { sharedFilesField, sharedFilesPath } from "../common/sharedFilesPath";
import { shareTargetParams } from "../common/shareTargetParams";

interface ShareTargetFiles {
  /** The MIME types the app takes, such as `"image/*"`. */
  files: string[];
  /** How many files of one share it takes; 10 when not given. */
  maxFiles?: number;
}

/**
 * `.manifest({ shareTarget: shareTarget("/incoming") })` puts an installed web app into the system's share sheet for
 * text and links, in browsers that know the field (Chrome and Edge on Android, Windows and ChromeOS), and with
 * `{ files: ["image/*"] }` for files of those types too. What arrives stays in the browser, and `useIncoming()` lists
 * it on the page named here.
 */
export const shareTarget = (page: string, { files = [], maxFiles }: Partial<ShareTargetFiles> = {}) => {
  if (!files.length) return { action: page, method: "GET" as const, params: { ...shareTargetParams } };
  const { pathname, search } = new URL(page, "https://page");
  return {
    action: `${pathname.replace(/\/$/, "")}${sharedFilesPath}${search}`,
    method: "POST" as const,
    enctype: "multipart/form-data" as const,
    params: { ...shareTargetParams, files: [{ name: sharedFilesField, accept: files }] },
    ...(maxFiles ? { maxFiles } : {}),
  };
};
