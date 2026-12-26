import { expect, test } from "bun:test";
import { AwsSigner } from "./awsSigner";

test("AwsSigner signs AWS's published examples as AWS does", () => {
  const signer = new AwsSigner({
    accessKey: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
  });
  const signatureOf = (path: string, headers?: Record<string, string>) => {
    const address = new URL(path, "https://examplebucket.s3.amazonaws.com");
    const { authorization } = signer.headersOf("GET", address, { headers, now: new Date("2013-05-24T00:00:00Z") });
    return authorization.split("Signature=")[1];
  };
  expect(signatureOf("/test.txt", { range: "bytes=0-9" })).toBe(
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  expect(signatureOf("/?lifecycle")).toBe("fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
  expect(signatureOf("/?max-keys=2&prefix=J")).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
});

test("AwsSigner signs a CloudFront request with a body as AWS's own client does", () => {
  const signer = new AwsSigner({ accessKey: "AK", secretAccessKey: "SK/+x", region: "us-east-1" }, "cloudfront");
  const address = new URL("https://cloudfront.amazonaws.com/2020-05-31/distribution/E1ABC/invalidation");
  const { authorization } = signer.headersOf("POST", address, {
    headers: { "content-type": "application/xml" },
    body: "<InvalidationBatch>한&amp;글</InvalidationBatch>",
    now: new Date("2026-12-25T06:07:08Z"),
  });
  expect(authorization).toBe(
    "AWS4-HMAC-SHA256 Credential=AK/20261225/us-east-1/cloudfront/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=914e81703cd4ec69cbe51453ea1e0016c081c5d4321f474aa8ae45669f1b5bff",
  );
});
