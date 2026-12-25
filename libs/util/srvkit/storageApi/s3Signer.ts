import { createHash, createHmac } from "node:crypto";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";

//? Bun's S3 client can neither copy an object nor read or set its ACL. Those requests carry no body and are signed here:
//? https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
export class S3Signer {
  static readonly #emptyBodyHash = createHash("sha256").digest("hex");
  readonly #credentials: Pick<ObjectStorageOptions, "accessKey" | "secretAccessKey" | "region">;

  constructor(credentials: Pick<ObjectStorageOptions, "accessKey" | "secretAccessKey" | "region">) {
    this.#credentials = credentials;
  }

  headersOf(method: string, address: URL, headers: Record<string, string> = {}, now = new Date()) {
    const { accessKey, secretAccessKey, region } = this.#credentials;
    const at = now.toISOString().replace(/[-:]|\.\d+/g, "");
    const scope = `${at.slice(0, 8)}/${region}/s3/aws4_request`;
    const sent = { ...headers, "x-amz-content-sha256": S3Signer.#emptyBodyHash, "x-amz-date": at };
    const signed = Object.entries({ ...sent, host: address.host }).sort(([a], [b]) => (a < b ? -1 : 1));
    const names = signed.map(([name]) => name).join(";");
    const query = [...address.searchParams]
      .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
      .sort()
      .join("&");
    const request = [
      method,
      address.pathname,
      query,
      ...signed.map(([name, value]) => `${name}:${value}`),
      "",
      names,
      S3Signer.#emptyBodyHash,
    ].join("\n");
    const hash = createHash("sha256").update(request).digest("hex");
    const key = scope
      .split("/")
      .reduce<string | Buffer>(
        (held, part) => createHmac("sha256", held).update(part).digest(),
        `AWS4${secretAccessKey}`,
      );
    const signature = createHmac("sha256", key).update(`AWS4-HMAC-SHA256\n${at}\n${scope}\n${hash}`).digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names}, Signature=${signature}`;
    return { ...sent, authorization };
  }
}
