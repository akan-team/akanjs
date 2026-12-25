import { describe, expect, it } from "bun:test";

import { DodoSignature } from "./dodoSignature";

//? The vector is the Standard Webhooks spec's own (secret, message id, timestamp, payload, signature).
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const timestamp = "1614265330";
const body = '{"test": 2432232314}';
const signature = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";
const sentMs = Number(timestamp) * 1000;

describe("DodoSignature", () => {
  it("signs the spec's vector to the spec's signature", () => {
    expect(`v1,${DodoSignature.of(secret, id, timestamp, body)}`).toBe(signature);
  });

  it("accepts the delivery when any one of several v1 signatures matches", () => {
    expect(DodoSignature.isValid(secret, { id, timestamp, signature }, body, sentMs)).toBe(true);
    const rotated = `v1,bm90IHRoaXMgb25l v1a,${signature.slice(3)} ${signature}`;
    expect(DodoSignature.isValid(secret, { id, timestamp, signature: rotated }, body, sentMs)).toBe(true);
  });

  it("refuses a changed body, id or timestamp, another secret, another version and a missing header", () => {
    const headers = { id, timestamp, signature };
    expect(DodoSignature.isValid(secret, headers, '{"test": 2432232315}', sentMs)).toBe(false);
    expect(DodoSignature.isValid(secret, { ...headers, id: `${id}x` }, body, sentMs)).toBe(false);
    expect(DodoSignature.isValid(secret, { ...headers, timestamp: "1614265331" }, body, sentMs)).toBe(false);
    expect(DodoSignature.isValid("whsec_b3RoZXIgc2VjcmV0", headers, body, sentMs)).toBe(false);
    expect(DodoSignature.isValid(secret, { ...headers, signature: `v2,${signature.slice(3)}` }, body, sentMs)).toBe(
      false,
    );
    expect(DodoSignature.isValid(secret, { ...headers, signature: null }, body, sentMs)).toBe(false);
    expect(DodoSignature.isValid("", headers, body, sentMs)).toBe(false);
    const signedByNobody = { ...headers, signature: `v1,${DodoSignature.of("whsec_", id, timestamp, body)}` };
    for (const empty of ["whsec_", "***"])
      expect(DodoSignature.isValid(empty, signedByNobody, body, sentMs)).toBe(false);
  });

  it("refuses a delivery sent more than five minutes away from now", () => {
    const headers = { id, timestamp, signature };
    expect(DodoSignature.isValid(secret, headers, body, sentMs + 300_000)).toBe(true);
    expect(DodoSignature.isValid(secret, headers, body, sentMs + 301_000)).toBe(false);
    expect(DodoSignature.isValid(secret, headers, body, sentMs - 301_000)).toBe(false);
    expect(DodoSignature.isValid(secret, { ...headers, timestamp: "soon" }, body, sentMs)).toBe(false);
  });
});
