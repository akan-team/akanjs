import { createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from "node:crypto";
import { AgeEncryptionError } from "./ageEncryptionError";
import { type Aead, ageBase64, type AgeKeyKind, type AgeStanza, openedStanza } from "./ageKeyKind";

// The classic key of age, and X25519 by raw bytes, which `node:crypto` takes in their DER wrapping only.
export class AgeX25519 implements AgeKeyKind {
  static readonly #spkiPrefix = Buffer.from("302a300506032b656e032100", "hex");
  static readonly #pkcs8Prefix = Buffer.from("302e020100300506032b656e04220420", "hex");
  readonly stanza = "X25519";
  readonly recipient = { hrp: "age", bytes: 32 };
  readonly identity = { hrp: "age-secret-key-", bytes: 32 };

  async wrap(aead: Aead, recipient: Uint8Array, fileKey: Uint8Array) {
    const secret = AgeX25519.generate();
    const share = AgeX25519.publicOf(secret);
    const key = AgeX25519.#wrapKey(AgeX25519.shared(secret, recipient), share, recipient);
    return { args: [this.stanza, ageBase64(share)], body: aead(key, new Uint8Array(12)).encrypt(fileKey) };
  }

  async unwrap(aead: Aead, identity: Uint8Array, { args, body }: AgeStanza) {
    const share = Buffer.from(args[1] ?? "", "base64");
    if (share.length !== 32) throw new AgeEncryptionError("malformedHeader", "malformed X25519 stanza");
    const shared = AgeX25519.shared(identity, share);
    if (shared.every((byte) => byte === 0)) return null;
    const key = AgeX25519.#wrapKey(shared, share, AgeX25519.publicOf(identity));
    return openedStanza(aead, key, new Uint8Array(12), body);
  }

  static #wrapKey(shared: Uint8Array, share: Uint8Array, recipient: Uint8Array) {
    const salt = Buffer.concat([share, recipient]);
    return new Uint8Array(hkdfSync("sha256", shared, salt, "age-encryption.org/v1/X25519", 32));
  }

  static generate() {
    const { privateKey } = generateKeyPairSync("x25519");
    return privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  }

  static publicOf(secret: Uint8Array) {
    return createPublicKey(AgeX25519.#privateKey(secret)).export({ format: "der", type: "spki" }).subarray(-32);
  }

  static shared(secret: Uint8Array, peer: Uint8Array) {
    const publicKey = createPublicKey({
      key: Buffer.concat([AgeX25519.#spkiPrefix, peer]),
      format: "der",
      type: "spki",
    });
    return diffieHellman({ privateKey: AgeX25519.#privateKey(secret), publicKey });
  }

  static #privateKey(secret: Uint8Array) {
    return createPrivateKey({ key: Buffer.concat([AgeX25519.#pkcs8Prefix, secret]), format: "der", type: "pkcs8" });
  }
}
