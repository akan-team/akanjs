import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { CompactSign } from "jose";

interface Issuer {
  name: string;
  privateKey: KeyObject;
}
interface Certificate extends Issuer {
  der: Buffer;
}
interface CertificateOptions {
  name: string;
  issuer?: Issuer;
  isAuthority?: boolean;
  extension?: string;
  from?: Date;
  until?: Date;
}

/** Certificates and purchases as the App Store signs them, with keys made here. */
export class StandInAppStore {
  static readonly receiptKey = "2a864886f76364060b01";
  static readonly receiptAuthority = "2a864886f76364060201";
  readonly root = StandInAppStore.certificate({ name: "Stand-in Root", isAuthority: true });
  readonly authority = StandInAppStore.certificate({
    name: "Stand-in Authority",
    issuer: this.root,
    isAuthority: true,
    extension: StandInAppStore.receiptAuthority,
  });
  readonly leaf = this.issue({});

  get rootFingerprint() {
    return createHash("sha256").update(this.root.der).digest("hex");
  }
  issue(options: Partial<CertificateOptions>): Certificate {
    const extension = StandInAppStore.receiptKey;
    return StandInAppStore.certificate({ name: "Stand-in Receipts", issuer: this.authority, extension, ...options });
  }
  async sign(purchase: object = {}, signer: { leaf?: Certificate; chain?: Certificate[] } = {}) {
    const leaf = signer.leaf ?? this.leaf;
    const chain = signer.chain ?? [leaf, this.authority, this.root];
    const transaction = {
      transactionId: "2000000001",
      originalTransactionId: "2000000001",
      bundleId: "com.example.app",
      productId: "coins_100",
      purchaseDate: 1790000000000,
      quantity: 1,
      type: "Consumable",
      signedDate: Date.now(),
      environment: "Production",
      ...purchase,
    };
    return await new CompactSign(new TextEncoder().encode(JSON.stringify(transaction)))
      .setProtectedHeader({ alg: "ES256", x5c: chain.map(({ der }) => der.toString("base64")) })
      .sign(leaf.privateKey);
  }

  static certificate({ name, issuer, isAuthority, extension, from, until }: CertificateOptions): Certificate {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const algorithm = der(0x30, oid("2a8648ce3d040302"));
    const extensions = [
      ...(isAuthority ? [der(0x30, oid("551d13"), der(0x04, der(0x30, der(0x01, Buffer.from([0xff])))))] : []),
      ...(extension ? [der(0x30, oid(extension), der(0x04, der(0x05)))] : []),
    ];
    const signed = der(
      0x30,
      der(0xa0, der(0x02, Buffer.from([2]))),
      der(0x02, Buffer.from([1])),
      algorithm,
      nameOf(issuer?.name ?? name),
      der(0x30, timeOf(from ?? new Date("2025-01-01")), timeOf(until ?? new Date("2045-01-01"))),
      nameOf(name),
      publicKey.export({ type: "spki", format: "der" }),
      ...(extensions.length ? [der(0xa3, der(0x30, ...extensions))] : []),
    );
    const signature = sign("sha256", signed, issuer?.privateKey ?? privateKey);
    return { name, privateKey, der: der(0x30, signed, algorithm, der(0x03, Buffer.from([0]), signature)) };
  }
}

const der = (tag: number, ...bodies: Buffer[]) => {
  const body = Buffer.concat(bodies);
  const size = body.length;
  const length = size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const nameOf = (name: string) => der(0x30, der(0x31, der(0x30, oid("550403"), der(0x0c, Buffer.from(name)))));
const timeOf = (date: Date) => der(0x18, Buffer.from(`${date.toISOString().replace(/[-:T]|\.\d+/g, "")}`));
