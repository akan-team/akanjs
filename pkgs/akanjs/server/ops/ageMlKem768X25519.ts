import { createHash, createHmac } from "node:crypto";
import { AgeEncryptionError } from "./ageEncryptionError";
import { type Aead, ageBase64, type AgeKeyKind, type AgeStanza, openedStanza } from "./ageKeyKind";
import { AgeX25519 } from "./ageX25519";

interface MlKem {
  importKey(
    format: "raw-public" | "raw-seed",
    key: Uint8Array,
    algorithm: string,
    extractable: boolean,
    usages: string[],
  ): Promise<CryptoKey>;
  encapsulateBits(algorithm: string, key: CryptoKey): Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>;
  decapsulateBits(algorithm: string, key: CryptoKey, ciphertext: Uint8Array): Promise<ArrayBuffer>;
}

// What `age-keygen` makes by itself since 1.4: ML-KEM-768 beside X25519 (X-Wing), sealed with HPKE (RFC 9180).
export class AgeMlKem768X25519 implements AgeKeyKind {
  static readonly #algorithm = "ML-KEM-768";
  static readonly #publicSize = 1184;
  static readonly #ciphertextSize = 1088;
  static readonly #combinerLabel = Buffer.from("\\.//^\\");
  static readonly #info = Buffer.from("age-encryption.org/mlkem768x25519");
  //? HPKE's numbers for MLKEM768-X25519, HKDF-SHA256 and ChaCha20-Poly1305.
  static readonly #labelPrefix = Buffer.from([...Buffer.from("HPKE-v1HPKE"), 0x64, 0x7a, 0, 1, 0, 3]);
  readonly stanza = "mlkem768x25519";
  readonly recipient = { hrp: "age1pq", bytes: AgeMlKem768X25519.#publicSize + 32 };
  readonly identity = { hrp: "age-secret-key-pq-", bytes: 32 };

  async wrap(aead: Aead, recipient: Uint8Array, fileKey: Uint8Array) {
    const mlKem = AgeMlKem768X25519.#mlKem();
    const mlKemKey = await mlKem.importKey(
      "raw-public",
      recipient.subarray(0, AgeMlKem768X25519.#publicSize),
      AgeMlKem768X25519.#algorithm,
      false,
      ["encapsulateBits"],
    );
    const { sharedKey, ciphertext } = await mlKem.encapsulateBits(AgeMlKem768X25519.#algorithm, mlKemKey);
    const peer = recipient.subarray(AgeMlKem768X25519.#publicSize);
    const secret = AgeX25519.generate();
    const share = AgeX25519.publicOf(secret);
    const { key, nonce } = AgeMlKem768X25519.#schedule(sharedKey, AgeX25519.shared(secret, peer), share, peer);
    const encapsulated = Buffer.concat([new Uint8Array(ciphertext), share]);
    return { args: [this.stanza, ageBase64(encapsulated)], body: aead(key, nonce).encrypt(fileKey) };
  }

  async unwrap(aead: Aead, identity: Uint8Array, { args, body }: AgeStanza) {
    const encapsulated = Buffer.from(args[1] ?? "", "base64");
    if (args.length !== 2 || encapsulated.length !== AgeMlKem768X25519.#ciphertextSize + 32 || body.length !== 32)
      throw new AgeEncryptionError("malformedHeader", `malformed ${this.stanza} stanza`);
    const mlKem = AgeMlKem768X25519.#mlKem();
    const secrets = createHash("shake256", { outputLength: 96 }).update(identity).digest();
    const mlKemKey = await mlKem.importKey("raw-seed", secrets.subarray(0, 64), AgeMlKem768X25519.#algorithm, false, [
      "decapsulateBits",
    ]);
    const sharedKey = await mlKem.decapsulateBits(
      AgeMlKem768X25519.#algorithm,
      mlKemKey,
      encapsulated.subarray(0, AgeMlKem768X25519.#ciphertextSize),
    );
    const secret = secrets.subarray(64);
    const share = encapsulated.subarray(AgeMlKem768X25519.#ciphertextSize);
    const { key, nonce } = AgeMlKem768X25519.#schedule(
      sharedKey,
      AgeX25519.shared(secret, share),
      share,
      AgeX25519.publicOf(secret),
    );
    return openedStanza(aead, key, nonce, body);
  }

  static #schedule(mlKemShared: ArrayBuffer, shared: Uint8Array, share: Uint8Array, recipient: Uint8Array) {
    const secret = createHash("sha3-256");
    for (const part of [new Uint8Array(mlKemShared), shared, share, recipient, AgeMlKem768X25519.#combinerLabel])
      secret.update(part);
    const none = new Uint8Array(0);
    const context = Buffer.concat([
      new Uint8Array(1),
      AgeMlKem768X25519.#extract(none, "psk_id_hash", none),
      AgeMlKem768X25519.#extract(none, "info_hash", AgeMlKem768X25519.#info),
    ]);
    const root = AgeMlKem768X25519.#extract(secret.digest(), "secret", none);
    return {
      key: AgeMlKem768X25519.#expand(root, "key", context, 32),
      nonce: AgeMlKem768X25519.#expand(root, "base_nonce", context, 12),
    };
  }

  static #extract(salt: Uint8Array, label: string, input: Uint8Array) {
    return createHmac("sha256", salt).update(AgeMlKem768X25519.#labelPrefix).update(label).update(input).digest();
  }

  static #expand(root: Uint8Array, label: string, context: Uint8Array, size: number) {
    return createHmac("sha256", root)
      .update(new Uint8Array([0, size]))
      .update(AgeMlKem768X25519.#labelPrefix)
      .update(label)
      .update(context)
      .update(new Uint8Array([1]))
      .digest()
      .subarray(0, size);
  }

  //? Bun has it, and its types do not say so yet.
  static #mlKem() {
    return crypto.subtle as unknown as MlKem;
  }
}
