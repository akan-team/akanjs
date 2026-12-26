interface Unpacked {
  kind: number;
  origin: string;
  roomId: string;
  payload: Buffer;
}

//* `[version][kind][origin length][origin][room length][room][payload]`; the payload is what the publisher hands its
//* own sockets, so a receiver needs no model.
export class RedisEnvelope {
  static readonly #version = 1;
  //* A `change` and a `mark` carry their id in the room field, which a server older than the id reads for neither.
  static readonly kind = {
    json: 0x6a,
    bytes: 0x62,
    change: 0x63,
    revoke: 0x72,
    recheck: 0x61,
    mark: 0x6d,
    pages: 0x70,
  } as const;

  static pack(
    origin: string,
    kind: keyof typeof RedisEnvelope.kind,
    roomId: string,
    payload: string | Uint8Array,
  ): Buffer {
    const sender = Buffer.from(origin, "utf-8");
    const room = Buffer.from(roomId, "utf-8");
    const header = Buffer.alloc(2 + 2 + sender.length + 2 + room.length);
    let offset = header.writeUInt8(RedisEnvelope.#version, 0);
    offset = header.writeUInt8(RedisEnvelope.kind[kind], offset);
    offset = header.writeUInt16BE(sender.length, offset);
    offset += sender.copy(header, offset);
    offset = header.writeUInt16BE(room.length, offset);
    room.copy(header, offset);
    const body = typeof payload === "string" ? Buffer.from(payload, "utf-8") : payload;
    return Buffer.concat([header, body]);
  }

  static unpack(buffer: Buffer, onOtherVersion: (version: number) => void): Unpacked | null {
    if (buffer.length < 6) return null;
    if (buffer.readUInt8(0) !== RedisEnvelope.#version) {
      onOtherVersion(buffer.readUInt8(0));
      return null;
    }
    const kind = buffer.readUInt8(1);
    let offset = 2;
    const originLength = buffer.readUInt16BE(offset);
    offset += 2;
    if (buffer.length < offset + originLength + 2) return null;
    const origin = buffer.subarray(offset, offset + originLength).toString("utf-8");
    offset += originLength;
    const roomLength = buffer.readUInt16BE(offset);
    offset += 2;
    if (buffer.length < offset + roomLength) return null;
    const roomId = buffer.subarray(offset, offset + roomLength).toString("utf-8");
    offset += roomLength;
    return { kind, origin, roomId, payload: buffer.subarray(offset) };
  }
}
