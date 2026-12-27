# `akanjs/client/native/file-picker`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface DirectoryFile extends PickedFile {
    path: string;
}

export type FilePicker = Plugin<FilePickerApi>;

export interface FilePickerApi {
    pickFiles(options?: PickFilesOptions): Promise<{
        files: PickedFile[];
    }>;
    saveFile(options: SaveFileOptions): Promise<SaveFileResult>;
    pickDirectory(options?: PickDirectoryOptions): Promise<PickDirectoryResult>;
    takeRestored(args: TakeRestoredArgs): Promise<RestoredFiles>;
}

export interface PickDirectoryOptions {
    limit?: number;
    forServer?: boolean;
    restoreKey?: string;
}

export interface PickDirectoryResult {
    name: null | string;
    files: DirectoryFile[];
    truncated: boolean;
    grant?: string;
}

export interface PickFilesOptions {
    types?: string[];
    multiple?: boolean;
    forServer?: boolean;
    keep?: boolean;
    restoreKey?: string;
}

export interface PickedFile extends FileRef {
    name: string;
    grant?: string;
    document?: ReadDocument;
}

export interface RestoredFile extends PickedFile {
    path?: string;
}

export interface RestoredFiles {
    method?: "pickDirectory" | "pickFiles";
    files: RestoredFile[];
    name?: string;
    truncated?: boolean;
}

export interface SaveFileOptions {
    name: string;
    data?: string;
    encoding?: "base64" | "utf8";
    url?: string;
    mime?: string;
    forServer?: boolean;
}

export interface SaveFileResult {
    saved: boolean;
    name?: string;
    grant?: string;
}

export interface TakeRestoredArgs {
    restoreKey: string;
}

export interface UseFilePicker {
    supported: {
        pickFiles: boolean;
        saveFile: boolean;
        pickDirectory: boolean;
    };
    pending: boolean;
    error: AkanNativeError | null;
    restored: RestoredFiles | null;
    pickFiles(options?: PickFilesOptions): Promise<PickedFile[] | null>;
    saveFile(options: SaveFileOptions): Promise<SaveFileResult | null>;
    pickDirectory(options?: PickDirectoryOptions): Promise<PickDirectoryResult | null>;
}

export declare const filePicker: FilePicker;

export declare function useFilePicker({ restoreKey }?: {
    restoreKey?: string;
}): UseFilePicker;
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
