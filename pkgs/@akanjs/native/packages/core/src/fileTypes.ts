// The file types of native.incoming.documents, as the build resolves them and the desktop app reads them.

import { MIME } from "./contract.ts";

/** A file type of `native.incoming.documents` as the running app reads it. */
export interface FileType {
  /** What the system calls such a file. */
  name: string;
  mime: string;
  /** Lower case, without the dot. */
  extensions: string[];
  /** The app makes these files, so the systems learn the type from it. */
  own: boolean;
  /** Apple's identifier, where the app names it. */
  uti?: string;
}

const extensionOf = (name: string) => /[^/\\]\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase();
/** @internal */
export const inFamily = (family: string, mime: string) => family.endsWith("/*") && mime.startsWith(family.slice(0, -1));

/** @internal The endings files of a type, or of a family of types, usually have. */
export const usualExtensions = (wanted: string): string[] =>
  Object.entries(MIME)
    .filter(([, mime]) => mime === wanted || inFamily(wanted, mime))
    .map(([extension]) => extension);

/** @internal The endings no system connects with the type without being told by the app. */
export const unusualExtensions = ({ mime, extensions, own }: FileType): string[] => {
  const usual = own ? [] : usualExtensions(mime);
  return extensions.filter((extension) => !usual.includes(extension));
};

/**
 * The type the app takes an opened file as, null when it takes none like it. The name counts before what the system
 * reports, which for a type of the app's own is often nothing. plugins/incoming/test/vectors/shared-text.json holds
 * the cases of this and of the phones' two.
 *
 * @internal
 */
export function openedType(types: readonly Pick<FileType, "mime" | "extensions">[], name: string, reported: string) {
  const mime = (reported.split(";")[0] ?? "").trim().toLowerCase();
  const ending = extensionOf(name);
  const named = ending ? types.find(({ extensions }) => extensions.includes(ending)) : undefined;
  if (named && !named.mime.endsWith("/*")) return named.mime;
  if (named) return inFamily(named.mime, mime) ? mime : "application/octet-stream";
  return types.some((type) => type.mime === mime || inFamily(type.mime, mime)) ? mime : null;
}
