import { createHmac, timingSafeEqual } from "node:crypto";

export interface DodoSignedHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

//? Standard Webhooks: HMAC-SHA256 of "<id>.<timestamp>.<raw body>" by the key after "whsec_"; any "v1," entry matches.
export class DodoSignature {
  static readonly toleranceSec = 5 * 60;

  static #keyOf(secret: string) {
    return Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  }

  static of(secret: string, id: string, timestamp: string, body: string) {
    return createHmac("sha256", DodoSignature.#keyOf(secret)).update(`${id}.${timestamp}.${body}`).digest("base64");
  }

  //? The timestamp window is the replay guard: a captured delivery replayed later than it fails here.
  static isValid(secret: string, { id, timestamp, signature }: DodoSignedHeaders, body: string, nowMs = Date.now()) {
    if (!secret || !DodoSignature.#keyOf(secret).length || !id || !timestamp || !signature) return false;
    const sentSec = Number(timestamp);
    if (!Number.isSafeInteger(sentSec) || Math.abs(nowMs / 1000 - sentSec) > DodoSignature.toleranceSec) return false;
    const expected = Buffer.from(DodoSignature.of(secret, id, timestamp, body));
    return signature.split(" ").some((entry) => {
      const [version, value] = entry.split(",");
      if (version !== "v1" || !value) return false;
      const received = Buffer.from(value);
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
  }
}
