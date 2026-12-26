# `akanjs/client/native/transfers`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface DownloadOptions {
    url: string;
    headers?: Record<string, string>;
    to: TransferFile;
    network?: TransferNetwork;
    title?: string;
}

export interface Transfer {
    id: string;
    kind: TransferKind;
    url: string;
    file: TransferFile;
    state: TransferState;
    bytes: number;
    total: null | number;
}

export type TransferBase = "cache" | "data";

export interface TransferEnd {
    id: string;
    kind: TransferKind;
    url: string;
    file: TransferFile;
    result: TransferResult;
    status?: number;
    error?: string;
    body?: string;
}

export interface TransferFile {
    base: TransferBase;
    path: string;
}

export interface TransferForm {
    field: string;
    fileName?: string;
    type?: string;
    fields?: Record<string, string>;
}

export type TransferKind = "download" | "upload";

export type TransferMethod = "POST" | "PUT";

export type TransferNetwork = "any" | "unmetered";

export interface TransferParts {
    size: number;
    field: string;
}

export interface TransferProgress {
    id: string;
    bytes: number;
    total: null | number;
}

export type TransferResult = "cancelled" | "done" | "failed";

export type TransferState = "failed" | "paused" | "running" | "waiting";

export type Transfers = Plugin<TransfersApi, TransfersEvents>;

export interface TransfersApi {
    download(options: DownloadOptions): Promise<{
        id: string;
    }>;
    upload(options: UploadOptions): Promise<{
        id: string;
    }>;
    list(): Promise<{
        transfers: Transfer[];
    }>;
    pause(options: {
        id: string;
    }): Promise<void>;
    resume(options: {
        id: string;
    }): Promise<void>;
    cancel(options: {
        id: string;
    }): Promise<void>;
}

export interface TransfersEvents {
    progress: TransferProgress;
    end: TransferEnd;
}

export interface UploadOptions {
    url: string;
    method?: TransferMethod;
    headers?: Record<string, string>;
    from: TransferFile;
    form?: TransferForm;
    parts?: TransferParts;
    forget?: boolean;
    network?: TransferNetwork;
    title?: string;
}

export declare const transfers: Transfers;
```
