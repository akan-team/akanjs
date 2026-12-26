import { bytesToBase64, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { fileBlob, type FileRef } from "../../../packages/core/src/index.ts";
import type { OpenOptions, RawOptions } from "./index.ts";

const isFileRef = (value: object): value is FileRef => "url" in value && typeof value.url === "string";

async function bytesOf(file: unknown): Promise<Uint8Array> {
  if (file instanceof Uint8Array) return file;
  if (typeof file === "object" && file !== null) {
    const blob = file instanceof Blob ? file : isFileRef(file) ? await fileBlob(file) : null;
    if (blob) return new Uint8Array(await blob.arrayBuffer());
  }
  throw invalidArgs("file must be the bytes of a PDF, a Blob or a file the app holds");
}

//? Readers take a PDF whose header comes a little late, after what a mail or a scanner put before it.
const isPdf = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");

/** What crosses the bridge for a PDF: a host cannot look a page's file up, so its bytes go along. */
export async function fileJob<T extends OpenOptions>(
  options: T,
): Promise<Omit<T, "element" | "file"> & { data: string }> {
  checkObject(options);
  const { element, file, ...job } = options;
  if (element) throw invalidArgs("element and file cannot be printed at once");
  const bytes = await bytesOf(file);
  if (!isPdf(bytes)) throw invalidArgs("file is not a PDF");
  return { ...job, data: bytesToBase64(bytes) };
}

export function rawJob(options: RawOptions): Omit<RawOptions, "data"> & { data: string } {
  const { data, ...job } = checkObject(options);
  if (!(data instanceof Uint8Array) || !data.length) throw invalidArgs("data must be a Uint8Array that is not empty");
  return { ...job, data: bytesToBase64(data) };
}
