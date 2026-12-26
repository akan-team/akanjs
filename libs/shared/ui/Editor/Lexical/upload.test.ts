import { beforeAll, describe, expect, it, mock } from "bun:test";

const fileOf = (name: string, type: string) => new File(["x"], name, { type });

describe("defaultUploadPolicy.accept", () => {
  let defaultUploadPolicy: typeof import("./upload").defaultUploadPolicy;
  let isAcceptedFile: typeof import("./upload").isAcceptedFile;

  //? The client barrel builds its fetch from the public env as it loads, and a unit test boots no app to give it one.
  beforeAll(async () => {
    mock.module("@libs/shared/client", () => ({ Err: class extends Error {} }));
    ({ defaultUploadPolicy, isAcceptedFile } = await import("./upload"));
  });

  it("takes an HTML page, by its type or its extension", () => {
    expect(isAcceptedFile(fileOf("report.html", "text/html"), defaultUploadPolicy.accept)).toBe(true);
    expect(isAcceptedFile(fileOf("REPORT.HTM", ""), defaultUploadPolicy.accept)).toBe(true);
  });

  it("takes the office and text formats a ticket is sent with", () => {
    for (const name of ["spec.hwp", "spec.hwpx", "notes.md", "rows.csv", "data.json", "call.m4a"])
      expect(isAcceptedFile(fileOf(name, name.endsWith(".m4a") ? "audio/mp4" : ""), defaultUploadPolicy.accept)).toBe(
        true,
      );
  });

  it("still refuses a program", () => {
    expect(isAcceptedFile(fileOf("setup.exe", "application/x-msdownload"), defaultUploadPolicy.accept)).toBe(false);
  });
});
