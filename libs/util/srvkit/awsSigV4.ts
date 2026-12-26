import { createHash, createHmac } from "node:crypto";

export interface AwsSigV4Request {
  method: string;
  host: string;
  path: string;
  query?: string;
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  now?: Date;
}

export class AwsSigV4 {
  static readonly algorithm = "AWS4-HMAC-SHA256";

  static #hash(data: string) {
    return createHash("sha256").update(data, "utf8").digest("hex");
  }

  static #hmac(key: string | Buffer, data: string) {
    return createHmac("sha256", key).update(data, "utf8").digest();
  }

  static stampOf(now: Date) {
    return now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  }

  static queryOf(params: URLSearchParams) {
    return [...params]
      .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
      .sort()
      .join("&");
  }

  //? `query` is taken as already canonical (sorted, RFC 3986 encoded), as `queryOf` writes it.
  static sign({
    method,
    host,
    path,
    query = "",
    headers,
    body,
    region,
    service,
    accessKeyId,
    secretAccessKey,
    now = new Date(),
  }: AwsSigV4Request): Record<string, string> {
    const amzDate = AwsSigV4.stampOf(now);
    const day = amzDate.slice(0, 8);
    const payloadHash = AwsSigV4.#hash(body);
    //? S3 refuses a request without x-amz-content-sha256 and checks it against the payload hash signed below; AWS's own
    //? CloudFront client sends it too.
    const payload = ["s3", "cloudfront"].includes(service) ? { "x-amz-content-sha256": payloadHash } : {};
    const signed: Record<string, string> = Object.fromEntries(
      Object.entries({ ...headers, ...payload, host, "x-amz-date": amzDate }).map(([name, value]) => [
        name.toLowerCase(),
        value.trim().replace(/\s+/g, " "),
      ]),
    );
    const names = Object.keys(signed).sort();
    const signedNames = names.join(";");
    const canonical = [
      method,
      path,
      query,
      ...names.map((name) => `${name}:${signed[name]}`),
      "",
      signedNames,
      payloadHash,
    ].join("\n");
    const scope = `${day}/${region}/${service}/aws4_request`;
    const toSign = [AwsSigV4.algorithm, amzDate, scope, AwsSigV4.#hash(canonical)].join("\n");
    const key = [day, region, service, "aws4_request"].reduce<string | Buffer>(
      (secret, part) => AwsSigV4.#hmac(secret, part),
      `AWS4${secretAccessKey}`,
    );
    const signature = createHmac("sha256", key).update(toSign, "utf8").digest("hex");
    const { host: _host, ...sent } = signed;
    return {
      ...sent,
      authorization: `${AwsSigV4.algorithm} Credential=${accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}`,
    };
  }
}
