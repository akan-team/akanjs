import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { Transform } from "node:stream";
import { envList } from "../serverEnv";
import { AgeEncryptionError } from "./ageEncryptionError";
import { type Aead, ageBase64, type AgeKeyKind, type AgeStanza } from "./ageKeyKind";
import { AgeMlKem768X25519 } from "./ageMlKem768X25519";
import { AgeX25519 } from "./ageX25519";
import type { SnapshotDecryptor } from "./snapshotRestore";
import type { SnapshotEncryption } from "./snapshotTypes";
import type { SnapshotEncryptor } from "./sqliteSnapshot";

interface AgeKey {
  kind: AgeKeyKind;
  bytes: Uint8Array;
}

// age v1 with the two kinds of key `age-keygen` makes, so an operator restores with `age -d -i key.txt`.
// ChaCha20-Poly1305 comes from @noble/ciphers, loaded lazily: Bun has it in neither node:crypto nor WebCrypto.
export class AgeEncryption {
  static readonly intro = "age-encryption.org/v1";
  static readonly chunkSize = 64 * 1024;
  static readonly tagSize = 16;
  static readonly #kinds: AgeKeyKind[] = [new AgeX25519(), new AgeMlKem768X25519()];
  static readonly #bech32Charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

  static async encryptor(recipients: string[]): Promise<SnapshotEncryptor> {
    const aead = await AgeEncryption.#aead();
    const keys = recipients.map((recipient) => AgeEncryption.parseRecipient(recipient));
    if (new Set(keys.map(({ kind }) => kind)).size > 1)
      throw new AgeEncryptionError(
        "invalidKey",
        "age1… and age1pq1… recipients do not go together: the file would be no safer than the weaker key makes it",
      );
    const encryption: SnapshotEncryption = { format: "age", recipients };
    return { encryption, extension: ".age", transform: () => AgeEncryption.#encryptStream(aead, keys) };
  }

  static async decryptor(identities: string[]): Promise<SnapshotDecryptor> {
    const aead = await AgeEncryption.#aead();
    const keys = identities.map((identity) => AgeEncryption.parseIdentity(identity));
    return { transform: () => AgeEncryption.#decryptStream(aead, keys) };
  }

  static async fromEnv(): Promise<SnapshotEncryptor | null> {
    const recipients = envList("AKAN_BACKUP_RECIPIENT") ?? [];
    return recipients.length ? await AgeEncryption.encryptor(recipients) : null;
  }

  static identitiesIn(text: string) {
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^AGE-SECRET-KEY-(PQ-)?1/.test(line));
  }

  static generateIdentity() {
    const secret = AgeX25519.generate();
    return {
      identity: AgeEncryption.#bech32Encode("age-secret-key-", secret).toUpperCase(),
      recipient: AgeEncryption.#bech32Encode("age", AgeX25519.publicOf(secret)),
    };
  }

  static parseRecipient(recipient: string): AgeKey {
    return AgeEncryption.#keyOf(recipient, "recipient", "AKAN_BACKUP_RECIPIENT takes an age1… or age1pq1… public key");
  }

  static parseIdentity(identity: string): AgeKey {
    return AgeEncryption.#keyOf(
      identity,
      "identity",
      "an identity is an AGE-SECRET-KEY-1… or AGE-SECRET-KEY-PQ-1… line",
    );
  }

  static #keyOf(text: string, half: "recipient" | "identity", expected: string): AgeKey {
    const key = text.trim().toLowerCase();
    const hrp = key.slice(0, Math.max(0, key.lastIndexOf("1")));
    const kind = AgeEncryption.#kinds.find((kind) => kind[half].hrp === hrp);
    if (!kind) throw new AgeEncryptionError("invalidKey", `${expected}, as age-keygen writes it`);
    const bytes = AgeEncryption.#bech32Decode(hrp, key.slice(hrp.length + 1), expected);
    if (bytes.length !== kind[half].bytes)
      throw new AgeEncryptionError("invalidKey", `an age key of this kind is ${kind[half].bytes} bytes`);
    return { kind, bytes };
  }

  static async #aead(): Promise<Aead> {
    const { chacha20poly1305 } = await import("@noble/ciphers/chacha.js");
    return (key, nonce) => chacha20poly1305(key, nonce);
  }

  static async #header(aead: Aead, recipients: AgeKey[], fileKey: Buffer) {
    const lines = [AgeEncryption.intro];
    for (const { kind, bytes } of recipients) {
      const { args, body } = await kind.wrap(aead, bytes, fileKey);
      lines.push(`-> ${args.join(" ")}`, ...AgeEncryption.#wrap(ageBase64(body)));
    }
    const beforeMac = `${lines.join("\n")}\n---`;
    const mac = createHmac("sha256", AgeEncryption.#hkdf(fileKey, Buffer.alloc(0), "header"))
      .update(beforeMac)
      .digest();
    return Buffer.from(`${beforeMac} ${ageBase64(mac)}\n`);
  }

  static #encryptStream(aead: Aead, recipients: AgeKey[]) {
    const fileKey = randomBytes(16);
    const payloadNonce = randomBytes(16);
    const streamKey = AgeEncryption.#hkdf(fileKey, payloadNonce, "payload");
    let pending: Buffer = Buffer.alloc(0);
    let counter = 0n;
    let started = false;
    const seal = (chunk: Buffer, last: boolean) =>
      aead(streamKey, AgeEncryption.#chunkNonce(counter++, last)).encrypt(chunk);
    const begin = async (stream: Transform) => {
      if (started) return;
      started = true;
      stream.push(await AgeEncryption.#header(aead, recipients, fileKey));
      stream.push(payloadNonce);
    };
    return AgeEncryption.#transform({
      async transform(stream, chunk) {
        await begin(stream);
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        //* A full chunk waits for more data: an exact 64KiB multiple ends on a full last chunk, never an empty one.
        while (pending.length > AgeEncryption.chunkSize) {
          stream.push(seal(pending.subarray(0, AgeEncryption.chunkSize), false));
          pending = pending.subarray(AgeEncryption.chunkSize);
        }
      },
      async flush(stream) {
        await begin(stream);
        stream.push(seal(pending, true));
      },
    });
  }

  static #decryptStream(aead: Aead, identities: AgeKey[]) {
    let buffered: Buffer = Buffer.alloc(0);
    let streamKey: Uint8Array | null = null;
    let counter = 0n;
    const sealedSize = AgeEncryption.chunkSize + AgeEncryption.tagSize;
    const open = (chunk: Buffer, last: boolean) => {
      if (!streamKey) throw new AgeEncryptionError("malformedHeader", "age payload before header");
      return aead(streamKey, AgeEncryption.#chunkNonce(counter++, last)).decrypt(chunk);
    };
    return AgeEncryption.#transform({
      async transform(stream, chunk) {
        buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
        if (!streamKey) {
          const parsed = await AgeEncryption.#readHeader(aead, buffered, identities);
          if (!parsed) return;
          streamKey = parsed.streamKey;
          buffered = buffered.subarray(parsed.consumed);
        }
        while (buffered.length > sealedSize) {
          stream.push(open(buffered.subarray(0, sealedSize), false));
          buffered = buffered.subarray(sealedSize);
        }
      },
      async flush(stream) {
        if (!streamKey) throw new AgeEncryptionError("malformedHeader", "truncated age header");
        const plain = open(buffered, true);
        if (plain.length === 0 && counter > 1n)
          throw new AgeEncryptionError("malformedPayload", "age payload ends with an empty chunk");
        stream.push(plain);
      },
    });
  }

  static #transform(steps: {
    transform(stream: Transform, chunk: Buffer): Promise<void>;
    flush(stream: Transform): Promise<void>;
  }) {
    const done = (step: Promise<void>, callback: (error?: Error) => void) => void step.then(() => callback(), callback);
    return new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        done(steps.transform(this, chunk), callback);
      },
      flush(callback) {
        done(steps.flush(this), callback);
      },
    });
  }

  static async #readHeader(aead: Aead, data: Buffer, identities: AgeKey[]) {
    const macAt = data.indexOf("\n--- ");
    if (macAt < 0) return null;
    const macEnd = data.indexOf("\n", macAt + 1);
    if (macEnd < 0 || data.length < macEnd + 1 + 16) return null;
    const text = data.subarray(0, macAt).toString("utf8");
    const lines = text.split("\n");
    if (lines[0] !== AgeEncryption.intro) throw new AgeEncryptionError("notAgeFile", "not an age v1 file");
    const stanzas: AgeStanza[] = [];
    for (let idx = 1; idx < lines.length;) {
      const line = lines[idx++] ?? "";
      if (!line.startsWith("-> ")) throw new AgeEncryptionError("malformedHeader", "malformed age stanza");
      let body = "";
      for (;;) {
        const bodyLine = lines[idx++] ?? "";
        body += bodyLine;
        if (bodyLine.length < 64) break;
      }
      stanzas.push({ args: line.slice(3).split(" "), body: Buffer.from(body, "base64") });
    }
    const fileKey = await AgeEncryption.#unwrapFileKey(aead, stanzas, identities);
    const macText = data.subarray(0, macAt + 4).toString("utf8");
    const mac = Buffer.from(data.subarray(macAt + 5, macEnd).toString("utf8"), "base64");
    const expected = createHmac("sha256", AgeEncryption.#hkdf(fileKey, Buffer.alloc(0), "header"))
      .update(macText)
      .digest();
    if (mac.length !== expected.length || !timingSafeEqual(mac, expected))
      throw new AgeEncryptionError("headerMacMismatch", "age header MAC mismatch");
    const nonce = data.subarray(macEnd + 1, macEnd + 17);
    return { streamKey: AgeEncryption.#hkdf(fileKey, nonce, "payload"), consumed: macEnd + 17 };
  }

  static async #unwrapFileKey(aead: Aead, stanzas: AgeStanza[], identities: AgeKey[]) {
    for (const { kind, bytes } of identities)
      for (const stanza of stanzas) {
        const fileKey = stanza.args[0] === kind.stanza ? await kind.unwrap(aead, bytes, stanza) : null;
        if (fileKey) return fileKey;
      }
    throw new AgeEncryptionError("noMatchingIdentity", "no identity matches any age recipient in this file");
  }

  static #chunkNonce(counter: bigint, last: boolean) {
    const nonce = new Uint8Array(12);
    let value = counter;
    for (let idx = 10; idx >= 0; idx--) {
      nonce[idx] = Number(value & 0xffn);
      value >>= 8n;
    }
    nonce[11] = last ? 1 : 0;
    return nonce;
  }

  static #hkdf(ikm: Uint8Array, salt: Uint8Array, info: string) {
    return new Uint8Array(hkdfSync("sha256", ikm, salt, info, 32));
  }

  static #wrap(value: string) {
    const lines: string[] = [];
    for (let idx = 0; idx < value.length; idx += 64) lines.push(value.slice(idx, idx + 64));
    //* age ends a stanza body at the first line shorter than 64 columns, so an exact multiple needs an empty one.
    if (value.length % 64 === 0) lines.push("");
    return lines;
  }

  static #bech32Polymod(values: number[]) {
    const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const value of values) {
      const top = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ value;
      for (let idx = 0; idx < 5; idx++) if ((top >>> idx) & 1) chk ^= generators[idx] ?? 0;
    }
    return chk;
  }

  static #hrpExpand(hrp: string) {
    const codes = [...hrp].map((char) => char.charCodeAt(0));
    return [...codes.map((code) => code >>> 5), 0, ...codes.map((code) => code & 31)];
  }

  static #convertBits(data: Iterable<number>, from: number, to: number, pad: boolean) {
    let acc = 0;
    let bits = 0;
    const out: number[] = [];
    const max = (1 << to) - 1;
    for (const value of data) {
      acc = (acc << from) | value;
      bits += from;
      while (bits >= to) {
        bits -= to;
        out.push((acc >>> bits) & max);
      }
    }
    if (pad && bits > 0) out.push((acc << (to - bits)) & max);
    else if (!pad && (bits >= from || (acc << (to - bits)) & max))
      throw new AgeEncryptionError("invalidKey", "invalid bech32 padding");
    return out;
  }

  static #bech32Encode(hrp: string, bytes: Uint8Array) {
    const data = AgeEncryption.#convertBits(bytes, 8, 5, true);
    const polymod = AgeEncryption.#bech32Polymod([...AgeEncryption.#hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
    const checksum = Array.from({ length: 6 }, (_, idx) => (polymod >>> (5 * (5 - idx))) & 31);
    return `${hrp}1${[...data, ...checksum].map((value) => AgeEncryption.#bech32Charset[value]).join("")}`;
  }

  static #bech32Decode(hrp: string, text: string, expected: string) {
    const data = [...text].map((char) => AgeEncryption.#bech32Charset.indexOf(char));
    if (data.length < 6 || data.some((code) => code < 0))
      throw new AgeEncryptionError("invalidKey", `${expected}; this one has characters no key has`);
    if (AgeEncryption.#bech32Polymod([...AgeEncryption.#hrpExpand(hrp), ...data]) !== 1)
      throw new AgeEncryptionError("invalidKey", `${expected}; this one is cut off or mistyped, its checksum fails`);
    return Buffer.from(AgeEncryption.#convertBits(data.slice(0, -6), 5, 8, false));
  }
}
