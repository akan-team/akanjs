# `akanjs/client/native/documents`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface DocumentFile extends FileRef {
    name: string;
    document: ReadDocument;
}

export type DocumentProblem = "changed" | "gone" | "refused" | "size";

export type Documents = Plugin<DocumentsApi>;

export interface DocumentsApi {
    open(args: {
        id: string;
    }): Promise<OpenDocumentResult>;
    save(options: SaveDocumentOptions): Promise<SaveDocumentResult>;
    recent(): Promise<{
        documents: KeptDocument[];
    }>;
}

export interface KeptDocument {
    id: string;
    name: string;
    writable: boolean;
    lasting: boolean;
}

export type OpenDocumentResult = {
    file: DocumentFile;
} | {
    file: null;
    reason: "gone" | "refused";
};

export interface ReadDocument extends KeptDocument {
    version: string;
}

export interface SaveDocumentOptions {
    document: ReadDocument;
    data: Blob | Uint8Array | string;
    overwrite?: boolean;
}

export type SaveDocumentResult = {
    saved: false;
    reason: DocumentProblem;
} | {
    saved: true;
    document: ReadDocument;
};

export declare const documents: Documents;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface FileRef {
    url: string;
    mime: string;
    size: number;
}
```
