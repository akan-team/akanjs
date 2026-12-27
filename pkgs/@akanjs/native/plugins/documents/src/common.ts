import type { FileRef } from "../../../packages/core/src/index.ts";

/** A file on the person's disk or in their cloud that the app may open again. */
export interface KeptDocument {
  /** Random, and good in this app on this device for who is signed in. */
  id: string;
  name: string;
  /** False: the app got it for reading alone. Offer to save a copy. */
  writable: boolean;
  /** False: the app may use it until it is closed, and does not find it again after that. */
  lasting: boolean;
}

/** The document as the page read it. */
export interface ReadDocument extends KeptDocument {
  /** What the file held then: `save` compares it, so that nobody's changes are lost. */
  version: string;
}

export interface DocumentFile extends FileRef {
  name: string;
  document: ReadDocument;
}

/**
 * `changed`: another app wrote the file since the page read it. `gone`: it was deleted, moved or renamed, or the app has
 * no right to it any more. `refused`: it is there, and the system or the person does not let the app read or write it.
 * `size`: no room for it.
 */
export type DocumentProblem = "changed" | "gone" | "refused" | "size";

export interface OpenedDocument {
  file?: DocumentFile;
  reason?: DocumentProblem;
}

export interface SavedDocument {
  document?: ReadDocument;
  reason?: DocumentProblem;
}

/** What crosses the bridge. */
export interface DocumentsBridge {
  open(args: { id: string }): Promise<OpenedDocument>;
  /** `version` is left out to write over whatever the file holds now. `data` is base64. */
  save(args: { id: string; version?: string; data: string }): Promise<SavedDocument>;
  recent(): Promise<{ documents: KeptDocument[] }>;
}

/** How many a device keeps: Android 10 and older give an app 128 rights in all. */
export const KEPT_DOCUMENTS = 100;
