import { expect, test } from "bun:test";
import { S3Signer } from "./s3Signer";

test("S3Signer signs AWS's published examples as AWS does", () => {
  const signer = new S3Signer({
    accessKey: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
  });
  const signatureOf = (path: string, headers?: Record<string, string>) => {
    const address = new URL(path, "https://examplebucket.s3.amazonaws.com");
    const { authorization } = signer.headersOf("GET", address, headers, new Date("2013-05-24T00:00:00Z"));
    return authorization.split("Signature=")[1];
  };
  expect(signatureOf("/test.txt", { range: "bytes=0-9" })).toBe(
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  expect(signatureOf("/?lifecycle")).toBe("fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
  expect(signatureOf("/?max-keys=2&prefix=J")).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
});
