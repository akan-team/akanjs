import type { LiveObject } from "./StandInCluster";

//? helm 4 stores a release as a protobuf Secret and has no JSON to fall back to; it does read a JSON answer.
export class ProtobufSecret {
  static readonly contentType = "application/vnd.kubernetes.protobuf";
  static readonly #magicBytes = 4;

  static decode(body: Uint8Array): LiveObject {
    const envelope = ProtobufSecret.#fields(body.subarray(ProtobufSecret.#magicBytes));
    const secret = ProtobufSecret.#fields(envelope.get(2)?.[0] ?? new Uint8Array());
    const metadata = ProtobufSecret.#fields(secret.get(1)?.[0] ?? new Uint8Array());
    const text = (bytes?: Uint8Array) => new TextDecoder().decode(bytes);
    const entries = <Value>(field: Uint8Array[] | undefined, read: (bytes?: Uint8Array) => Value) =>
      Object.fromEntries(
        (field ?? []).map((entry) => {
          const pair = ProtobufSecret.#fields(entry);
          return [text(pair.get(1)?.[0]), read(pair.get(2)?.[0])];
        }),
      );
    return {
      metadata: { name: text(metadata.get(1)?.[0]), labels: entries(metadata.get(11), text) },
      data: entries(secret.get(2), (bytes) => Buffer.from(bytes ?? []).toString("base64")),
      type: text(secret.get(3)?.[0]),
    };
  }

  static #fields(bytes: Uint8Array): Map<number, Uint8Array[]> {
    const fields = new Map<number, Uint8Array[]>();
    let offset = 0;
    const varint = () => {
      let value = 0;
      for (let shift = 1; ; shift *= 128) {
        const byte = bytes[offset++] ?? 0;
        value += (byte & 127) * shift;
        if (byte < 128) return value;
      }
    };
    while (offset < bytes.length) {
      const tag = varint();
      if ((tag & 7) === 0) {
        varint();
        continue;
      }
      if ((tag & 7) !== 2) throw new Error(`a Secret has no field of wire type ${tag & 7}`);
      const length = varint();
      fields.set(tag >>> 3, [...(fields.get(tag >>> 3) ?? []), bytes.subarray(offset, offset + length)]);
      offset += length;
    }
    return fields;
  }
}
