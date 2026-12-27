import { bytesToBase64, checkFlag, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import type { DocumentFile, DocumentProblem, DocumentsBridge, KeptDocument, ReadDocument } from "./common.ts";
import { web } from "./web.ts";

export type { DocumentFile, DocumentProblem, KeptDocument, ReadDocument } from "./common.ts";

export interface SaveDocumentOptions {
  /** As the file the page shows came with it, or as the last `save` answered it. */
  document: ReadDocument;
  /** The whole new content. */
  data: string | Blob | Uint8Array;
  /** Writes over what another app saved meanwhile. Ask the person first. Default false. */
  overwrite?: boolean;
}

/** `document` is what the next `save` takes. */
export type SaveDocumentResult = { saved: true; document: ReadDocument } | { saved: false; reason: DocumentProblem };

export type OpenDocumentResult = { file: DocumentFile } | { file: null; reason: "gone" | "refused" };

/**
 * The person's own files, opened again and saved in place: those the app was opened with (`native.incoming.documents`,
 * `document` of an item's file) and those of `filePicker.pickFiles({ keep: true })`. A document belongs to who is signed
 * in, and goes when they sign out. No path reaches the page, and it can name none.
 * A browser has this where it has file handles (Chrome and Edge on a computer); elsewhere `isSupported("save")` is false.
 */
export interface DocumentsApi {
  /** Reads a document of `recent()` again. A browser may ask the person, so call it from a click. */
  open(args: { id: string }): Promise<OpenDocumentResult>;
  /**
   * Replaces the content of the file itself. Whatever goes wrong, the file keeps what it held, and the answer says why.
   * A browser may ask the person, so call it from a click or a key.
   */
  save(options: SaveDocumentOptions): Promise<SaveDocumentResult>;
  /** The last 100 documents, the newest first, without those that are gone. */
  recent(): Promise<{ documents: KeptDocument[] }>;
}

const handle = definePlugin<DocumentsBridge>("documents", { methods: ["open", "save", "recent"], web });

const bytesOf = async (data: unknown) => {
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  throw invalidArgs("data must be a string, a Blob or a Uint8Array");
};

const idOf = (args: Record<string, unknown>, what: string) => {
  if (typeof args.id !== "string" || !args.id) throw invalidArgs(`${what} must be the id of a document`);
  return args.id;
};

export type Documents = Plugin<DocumentsApi>;

export const documents: Documents = Object.freeze({
  ...handle,
  open: async (args: { id: string }, call?: CallOptions): Promise<OpenDocumentResult> => {
    const { file, reason } = await handle.open({ id: idOf(checkObject(args, "the argument"), "id") }, call ?? {});
    return file ? { file } : { file: null, reason: reason === "refused" ? reason : "gone" };
  },
  save: async (options: SaveDocumentOptions, call?: CallOptions): Promise<SaveDocumentResult> => {
    const { document, data, overwrite } = checkObject(options);
    const kept = checkObject(document, "document");
    const id = idOf(kept, "document.id");
    if (typeof kept.version !== "string") throw invalidArgs("document must be one the page has read");
    const { version } = kept;
    const content = bytesToBase64(await bytesOf(data));
    const args = checkFlag(overwrite, "overwrite") ? { id, data: content } : { id, version, data: content };
    const saved = await handle.save(args, call ?? {});
    return saved.document
      ? { saved: true, document: saved.document }
      : { saved: false, reason: saved.reason ?? "gone" };
  },
});
