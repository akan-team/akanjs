//* The few calls Bun's S3 client makes, over memory: a test never reaches a bucket.
export class BucketStandIn {
  static readonly accessKeyId = "STANDINKEYID";
  static readonly secretAccessKey = "standin-secret-value";
  readonly objects = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly calls: string[] = [];
  /** Answers instead of the bucket when it returns something. */
  refuse: (method: string, key: string) => Response | undefined = () => undefined;
  /** What the bucket keeps of the bytes it was sent. */
  keepAs: (key: string, bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> = (_, bytes) => bytes;
  readonly #parts = new Map<string, Map<number, Uint8Array>>();
  readonly #server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => await this.#answer(req) });

  get env() {
    return {
      AKAN_BACKUP_TARGET: "s3://standin/nightly",
      AKAN_BACKUP_S3_ENDPOINT: `http://127.0.0.1:${this.#server.port}`,
      AKAN_BACKUP_S3_ACCESS_KEY_ID: BucketStandIn.accessKeyId,
      AKAN_BACKUP_S3_SECRET_ACCESS_KEY: BucketStandIn.secretAccessKey,
    };
  }

  stop() {
    this.#server.stop(true);
  }

  static error(status: number, code: string, message: string) {
    return new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`, {
      status,
    });
  }

  async #answer(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const key = decodeURIComponent(url.pathname).replace(/^\/standin\/?/, "");
    const upload = url.searchParams.get("uploadId");
    this.calls.push(`${req.method} ${key || `?prefix=${url.searchParams.get("prefix")}`}`);
    const refused = this.refuse(req.method, key);
    if (refused) return refused;
    if (url.searchParams.has("uploads")) {
      this.#parts.set(key, new Map());
      return new Response(
        `<InitiateMultipartUploadResult><Bucket>standin</Bucket><Key>${key}</Key><UploadId>u</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    if (req.method === "PUT") {
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (upload) this.#parts.get(key)?.set(Number(url.searchParams.get("partNumber")), bytes);
      else this.objects.set(key, this.keepAs(key, bytes));
      return new Response("", { headers: { etag: '"x"' } });
    }
    if (req.method === "POST" && upload) {
      const parts = [...(this.#parts.get(key) ?? [])].sort(([a], [b]) => a - b).map(([, bytes]) => bytes);
      this.objects.set(key, this.keepAs(key, Buffer.concat(parts)));
      return new Response(`<CompleteMultipartUploadResult><ETag>"x"</ETag></CompleteMultipartUploadResult>`);
    }
    if (req.method === "DELETE") {
      this.objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (url.searchParams.has("list-type")) return this.#list(url.searchParams.get("prefix") ?? "", url.searchParams);
    const found = this.objects.get(key);
    return found ? new Response(found) : BucketStandIn.error(404, "NoSuchKey", "no such key");
  }

  //? Two keys to a page, so a caller that reads the first page alone is found out.
  #list(prefix: string, query: URLSearchParams) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const from = Number(query.get("continuation-token") ?? 0);
    const next = from + 2 < keys.length ? String(from + 2) : null;
    const contents = keys
      .slice(from, from + 2)
      .map((key) => `<Contents><Key>${key}</Key><Size>${this.objects.get(key)?.length}</Size></Contents>`);
    return new Response(
      `<?xml version="1.0"?><ListBucketResult><Name>standin</Name><IsTruncated>${!!next}</IsTruncated>${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}${contents.join("")}</ListBucketResult>`,
      { headers: { "content-type": "application/xml" } },
    );
  }
}
