export type Aead = (
  key: Uint8Array,
  nonce: Uint8Array,
) => {
  encrypt(data: Uint8Array): Uint8Array;
  decrypt(data: Uint8Array): Uint8Array;
};

export interface AgeStanza {
  args: string[];
  body: Uint8Array;
}

/** A kind of key a file is sealed for: `wrap` with the public half, and `unwrap` with the secret one. */
export interface AgeKeyKind {
  readonly stanza: string;
  readonly recipient: { hrp: string; bytes: number };
  readonly identity: { hrp: string; bytes: number };
  wrap(aead: Aead, recipient: Uint8Array, fileKey: Uint8Array): Promise<AgeStanza>;
  /** Null for a stanza that is sealed for another key. */
  unwrap(aead: Aead, identity: Uint8Array, stanza: AgeStanza): Promise<Uint8Array | null>;
}

export const ageBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

/** Null where the stanza is another recipient's: its body does not authenticate under this key. */
export const openedStanza = (aead: Aead, key: Uint8Array, nonce: Uint8Array, body: Uint8Array) => {
  try {
    return aead(key, nonce).decrypt(body);
  } catch {
    return null;
  }
};
