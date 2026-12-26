import { X509Certificate } from "node:crypto";
import { compactVerify, decodeProtectedHeader } from "jose";

export interface AppleTransaction {
  transactionId: string;
  originalTransactionId?: string;
  webOrderLineItemId?: string;
  bundleId: string;
  productId: string;
  purchaseDate: number;
  signedDate: number;
  environment: string;
  quantity?: number;
  expiresDate?: number;
  revocationDate?: number;
  isUpgraded?: boolean;
  appAccountToken?: string;
}

/** What the App Store signed, read once its signature leads to Apple's own root certificate. */
export class AppleReceipt {
  //? SHA-256 of "Apple Root CA - G3" (https://www.apple.com/certificateauthority/), which is valid until 2039.
  static rootFingerprint = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
  //? The same root stands behind certificates that developers get from Apple. Only these extensions tell the key of
  //? receipts (1.2.840.113635.100.6.11.1) and the authority over it (1.2.840.113635.100.6.2.1) from those.
  static readonly #receiptKey = "2a864886f76364060b01";
  static readonly #receiptAuthority = "2a864886f76364060201";

  static async read(jws: string): Promise<AppleTransaction> {
    const transaction = await AppleReceipt.open<AppleTransaction>(jws);
    //? The same key signs the app's own download and its notifications, which name no sale.
    if (!transaction.transactionId || !transaction.productId) throw new TypeError("it is not about a sale");
    return transaction;
  }
  static async open<Signed extends { signedDate: number }>(jws: string): Promise<Signed> {
    const [leaf, authority, root] = AppleReceipt.#chainOf(jws);
    if (root.fingerprint256.replaceAll(":", "").toLowerCase() !== AppleReceipt.rootFingerprint)
      throw new TypeError("its certificates end at another root");
    if (!AppleReceipt.#isIssued(leaf, authority) || !AppleReceipt.#isIssued(authority, root))
      throw new TypeError("its certificates did not issue one another");
    if (
      !AppleReceipt.#extensionsOf(leaf).includes(AppleReceipt.#receiptKey) ||
      !AppleReceipt.#extensionsOf(authority).includes(AppleReceipt.#receiptAuthority)
    )
      throw new TypeError("its certificate is not one for receipts");
    const { payload } = await compactVerify(jws, leaf.publicKey, { algorithms: ["ES256"] });
    const signed = JSON.parse(new TextDecoder().decode(payload)) as Signed;
    //? Held against the day it was signed, as Apple's own library does: a purchase may be redeemed much later.
    if (![leaf, authority, root].every((certificate) => AppleReceipt.#isValidAt(certificate, signed.signedDate)))
      throw new TypeError("a certificate was not valid on the day it was signed");
    return signed;
  }
  static #chainOf(jws: string) {
    const { x5c } = decodeProtectedHeader(jws);
    if (!Array.isArray(x5c) || x5c.length !== 3) throw new TypeError("it does not carry its three certificates");
    const [leaf, authority, root] = x5c.map((text) => new X509Certificate(Buffer.from(String(text), "base64")));
    if (!leaf || !authority || !root) throw new TypeError("it does not carry its three certificates");
    return [leaf, authority, root] as const;
  }
  static #isIssued(certificate: X509Certificate, issuer: X509Certificate) {
    return issuer.ca && certificate.checkIssued(issuer) && certificate.verify(issuer.publicKey);
  }
  static #isValidAt({ validFrom, validTo }: X509Certificate, time: number) {
    return Date.parse(validFrom) <= time && time <= Date.parse(validTo);
  }
  //? node:crypto does not name a certificate's extensions, and a search through its bytes would also find a name or a
  //? key that spells one, so its DER is read: Certificate > TBSCertificate > [3] > Extensions > Extension > extnID.
  static #extensionsOf({ raw }: X509Certificate) {
    const [signed] = AppleReceipt.#partsOf(AppleReceipt.#partsOf(raw)[0]?.body);
    const tagged = AppleReceipt.#partsOf(signed?.body).find(({ tag }) => tag === 0xa3);
    return AppleReceipt.#partsOf(AppleReceipt.#partsOf(tagged?.body)[0]?.body).map(({ body }) =>
      AppleReceipt.#partsOf(body)[0]?.body.toString("hex"),
    );
  }
  static #partsOf(der: Buffer = Buffer.alloc(0)) {
    const parts: { tag: number; body: Buffer }[] = [];
    for (let at = 0; at < der.length;) {
      const short = der.readUInt8(at + 1);
      const lengthBytes = short < 0x80 ? 0 : short - 0x80;
      const start = at + 2 + lengthBytes;
      const end = start + (lengthBytes ? der.readUIntBE(at + 2, lengthBytes) : short);
      parts.push({ tag: der.readUInt8(at), body: der.subarray(start, end) });
      at = end;
    }
    return parts;
  }
}
