import { afterEach, describe, expect, test } from "bun:test";
import { StoredFileUrl } from "./storedFileUrl";

const previous = process.env.AKAN_API_PREFIX;
afterEach(() => {
  if (previous === undefined) delete process.env.AKAN_API_PREFIX;
  else process.env.AKAN_API_PREFIX = previous;
});

describe("StoredFileUrl.pathOf", () => {
  test("an app with an API prefix of its own finds what 4.0.0 stored under /api on its own route", () => {
    process.env.AKAN_API_PREFIX = "/backend";
    for (const stored of [
      "/backend/localFile/getBlob/memo/a.png",
      "/api/localFile/getBlob/memo/a.png",
      "http://localhost:8282/api/localFile/getBlob/memo/a.png",
    ])
      expect(StoredFileUrl.pathOf(stored)).toBe("/backend/localFile/getBlob/memo/a.png");
  });

  test("an address of anything else is none of its files", () => {
    process.env.AKAN_API_PREFIX = "/backend";
    for (const url of [
      "/api/user/me",
      "/api/localFile/getBlobs/a.png",
      "/other/localFile/getBlob/a.png",
      "https://cdn.example.com/api/localFile/getBlob/a.png",
      "http://localhost.example.com/api/localFile/getBlob/a.png",
    ])
      expect(StoredFileUrl.pathOf(url)).toBeNull();
  });
});
