import { AwsSigV4 } from "../awsSigV4";
import type { ObjectStorageOptions } from "./objectStorageApi.helper";

//? Bun's S3 client can neither copy an object nor read or set its ACL, and AWS's own for CloudFront brings 33 packages.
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
    return AwsSigV4.sign({
      method,
      host: address.host,
      path: address.pathname,
      query: AwsSigV4.queryOf(address.searchParams),
      headers,
      body,
      region,
      service: this.#service,
      accessKeyId: accessKey,
      secretAccessKey,
      now,
    });
  }
}
