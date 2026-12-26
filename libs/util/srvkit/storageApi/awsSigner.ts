import { createHash, createHmac } from "node:crypto";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";

//? Bun's S3 client can neither copy an object nor read or set its ACL, and AWS's own for CloudFront brings 33 packages:
//? https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
export class AwsSigner {
  readonly #credentials: Pick<ObjectStorageOptions, "accessKey" | "secretAccessKey" | "region">;
  readonly #service: "s3" | "cloudfront";

  constructor(
    credentials: Pick<ObjectStorageOptions, "accessKey" | "secretAccessKey" | "region">,
    service: "s3" | "cloudfront" = "s3",
  ) {
    this.#credentials = credentials;
    this.#service = service;
  }

  headersOf(
    method: string,
    address: URL,
    { headers = {}, body = "", now = new Date() }: { headers?: Record<string, string>; body?: string; now?: Date } = {},
  ) {
    const { accessKey, secretAccessKey, region } = this.#credentials;
    const at = now.toISOString().replace(/[-:]|\.\d+/g, "");
    const scope = `${at.slice(0, 8)}/${region}/${this.#service}/aws4_request`;
    const bodyHash = createHash("sha256").update(body).digest("hex");
    const sent = { ...headers, "x-amz-content-sha256": bodyHash, "x-amz-date": at };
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
      bodyHash,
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
