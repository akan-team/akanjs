import type { FoundFile } from "../../../packages/desktop/src/personFiles.ts";
import type { ReadDocument } from "./common.ts";

/** The documents plugin, for those that hand it a file. An app without the plugin has none, and keeps nothing. */
export interface DesktopDocumentKeeper {
  /**
   * `account`: who was signed in when the person chose the file, null for nobody, and then it is for who is now or signs
   * in next. Undefined when somebody else is signed in by now.
   */
  keep(path: string, mime: string, account?: string | null): string | undefined;
  /** The document with this id as the file is now, for who is signed in. */
  read(id: string, found: FoundFile): Promise<ReadDocument | undefined>;
}

let keeper: DesktopDocumentKeeper | null = null;

export const keepsDocuments = (next: DesktopDocumentKeeper | null) => void (keeper = next);

export const documentKeeper = () => keeper;
