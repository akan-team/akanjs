import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

interface Opened<Head> {
  head: Head;
  content: Uint8Array<ArrayBuffer>;
}

/**
 * What one version of an app puts into the cache for the others to serve runs as script on the app's own origin, and a
 * cache is shared with whoever else writes to it. So each entry is signed with a key only the app's servers can make.
 */
export class ClientFileSeal {
  static readonly #label = "akan.client-files";
  static readonly #macBytes = 32;
  readonly #key: Buffer;

  constructor(secret: string) {
    this.#key = Buffer.from(hkdfSync("sha256", secret, "", ClientFileSeal.#label, 32));
  }

  static fromEnv(): ClientFileSeal | null {
    const secret = process.env.JWT_SECRET;
    return secret ? new ClientFileSeal(secret) : null;
  }

  seal(kind: string, head: object, content: Uint8Array = new Uint8Array()): Buffer {
    const headBytes = Buffer.from(JSON.stringify(head));
    const headLength = Buffer.alloc(4);
    headLength.writeUInt32BE(headBytes.byteLength);
    const body = Buffer.concat([headLength, headBytes, content]);
    return Buffer.concat([this.#mac(kind, body), body]);
  }

  /** `null` for anything these servers did not write as this `kind`. */
  open<Head>(kind: string, sealed: unknown): Opened<Head> | null {
    if (!(sealed instanceof Uint8Array)) return null;
    const bytes = Buffer.from(sealed);
    const body = bytes.subarray(ClientFileSeal.#macBytes);
    if (body.byteLength < 4) return null;
    if (!timingSafeEqual(bytes.subarray(0, ClientFileSeal.#macBytes), this.#mac(kind, body))) return null;
    const contentAt = 4 + body.readUInt32BE();
    return {
      head: JSON.parse(body.toString("utf8", 4, contentAt)) as Head,
      content: new Uint8Array(body.subarray(contentAt)),
    };
  }

  #mac(kind: string, body: Buffer): Buffer {
    return createHmac("sha256", this.#key).update(`${kind}\n`).update(body).digest();
  }
}
