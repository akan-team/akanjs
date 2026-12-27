# `akanjs/client/native/nfc`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Nfc extends Omit<Plugin<NfcApi>, "readTag" | "writeTag"> {
    readTag(options?: ReadTagOptions, call?: CallOptions): Promise<{
        records: NfcRecord[];
    }>;
    writeTag(options: WriteTagOptions, call?: CallOptions): Promise<void>;
}

export interface NfcApi {
    getState(): Promise<{
        state: NfcState;
    }>;
    readTag(options: {
        message?: string;
    }): Promise<{
        records: RawRecord[];
    }>;
    writeTag(options: {
        message?: string;
        records: RawRecord[];
    }): Promise<void>;
}

export type NfcReason = "notNdef" | "off" | "readOnly" | "tooSmall" | "unfinished";

export type NfcRecord = WritableRecord | {
    type: "other";
    name: string;
    data: Uint8Array;
};

export type NfcState = "off" | "on" | "unsupported";

export interface RawRecord {
    format: number;
    type: string;
    payload: string;
}

export interface ReadTagOptions {
    message?: string;
}

export type WritableRecord = {
    type: "mime";
    mime: string;
    data: Uint8Array;
} | {
    type: "text";
    text: string;
    language?: string;
} | {
    type: "url";
    url: string;
};

export interface WriteTagOptions extends ReadTagOptions {
    records: WritableRecord[];
}

export declare const nfc: Nfc;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface CallOptions {
    signal?: AbortSignal;
}
```
