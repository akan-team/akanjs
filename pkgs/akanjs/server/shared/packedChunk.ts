export interface PackedChunkFields {
  data: Uint8Array;
  packed?: boolean;
}

/** Page bytes on their way to a serving process that reads them itself: zstd, at 0.2 ms for 150 KB and 0.06 ms back. */
export class PackedChunk {
  /** Under a KB the frame costs more than the repetition it removes. */
  static readonly #minBytes = 1024;
  static readonly #level = 1;

  static of(data: Uint8Array): PackedChunkFields {
    if (data.byteLength < PackedChunk.#minBytes) return { data: PackedChunk.exact(data) };
    return { data: Bun.zstdCompressSync(data as Uint8Array<ArrayBuffer>, { level: PackedChunk.#level }), packed: true };
  }

  static bytesOf({ data, packed }: PackedChunkFields): Uint8Array {
    return packed ? Bun.zstdDecompressSync(data as Uint8Array<ArrayBuffer>) : data;
  }

  //? A message carries the whole buffer under a view: a chunk of 100 bytes cut from one of 16 KB costs 16 KB.
  static exact(data: Uint8Array): Uint8Array {
    return data.byteLength === data.buffer.byteLength ? data : new Uint8Array(data);
  }
}
