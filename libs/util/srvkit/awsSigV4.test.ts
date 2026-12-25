import { describe, expect, test } from "bun:test";

import { AwsSigV4 } from "./awsSigV4";

describe("AwsSigV4", () => {
  test("signs AWS's documented IAM ListUsers example to its published signature", () => {
    const headers = AwsSigV4.sign({
      method: "GET",
      host: "iam.amazonaws.com",
      path: "/",
      query: "Action=ListUsers&Version=2010-05-08",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: "",
      region: "us-east-1",
      service: "iam",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(headers).toEqual({
      "content-type": "application/x-www-form-urlencoded; charset=utf-8",
      "x-amz-date": "20150830T123600Z",
      authorization:
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    });
  });

  const s3Example = {
    host: "examplebucket.s3.amazonaws.com",
    body: "",
    region: "us-east-1",
    service: "s3",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    now: new Date("2013-05-24T00:00:00Z"),
  };
  const emptyHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

  test("signs AWS's documented S3 GET Object example, sending the payload hash", () => {
    const headers = AwsSigV4.sign({
      ...s3Example,
      method: "GET",
      path: "/test.txt",
      headers: { Range: "bytes=0-9" },
    });
    expect(headers).toEqual({
      range: "bytes=0-9",
      "x-amz-content-sha256": emptyHash,
      "x-amz-date": "20130524T000000Z",
      authorization:
        "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    });
  });

  test("signs AWS's documented S3 list example with its canonical query", () => {
    const headers = AwsSigV4.sign({
      ...s3Example,
      method: "GET",
      path: "/",
      query: "max-keys=2&prefix=J",
      headers: {},
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });

  test("leaves the payload header off every service but S3", () => {
    const headers = AwsSigV4.sign({ ...s3Example, service: "ses", method: "POST", path: "/", headers: {} });
    expect(headers["x-amz-content-sha256"]).toBeUndefined();
  });
});
