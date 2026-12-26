import { afterEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execOrThrow } from "../src/lib/exec.ts";
import { toPlist } from "../src/lib/plist.ts";
import { signerId, signerOf } from "../src/lib/signer.ts";
import { codesign, type Signature, standInTools } from "./fixtures/stand-in-tools.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "akan-native-signer-"));

describe("who signed a framework", () => {
  afterEach(() => mock.restore());
  const signer = (signature: Signature) => {
    standInTools((command) => codesign(command, signature));
    return signerOf("/sdk/Sdk.xcframework", "sdk.zip", scratch()).catch(String);
  };
  const company = { by: "Apple Distribution: Example Inc. (ABCDE12345)", team: "ABCDE12345" };

  test("a team is named once Apple's certificate for it is behind the signature", async () => {
    expect(await signer({ ...company, isProven: true })).toBe("Example Inc. (ABCDE12345)");
    const hash = createHash("sha256").update(`the certificate of ${company.by}`).digest("hex");
    const claimed = await signer(company);
    expect(claimed).toBe(`${company.by}, not issued by Apple (certificate ${hash})`);
    expect(signerId(claimed)).toBe(hash);
    expect(signerId("Example Inc. (ABCDE12345)")).toBe("ABCDE12345");
  });

  test("a signature that names nobody counts as none", async () => {
    expect(await signer({ by: "nobody" })).toBe(undefined);
    expect(await signer({ by: "ad hoc" })).toBe(undefined);
  });

  test("a file changed after it was signed stops, and so does an answer that cannot be read", async () => {
    expect(await signer({ ...company, isProven: true, isBroken: true })).toContain(
      "sdk.zip: its files differ from what was signed: /sdk/Sdk.xcframework: a sealed resource is missing or invalid",
    );
    standInTools(() => ({ code: 1, stderr: "No such file or directory" }));
    expect(await signerOf("/sdk/none", "sdk.zip", scratch()).catch(String)).toContain(
      "sdk.zip: its signature could not be read: No such file or directory",
    );
  });
});

test.skipIf(process.platform !== "darwin")("codesign itself says so of a framework signed ad hoc", async () => {
  const dir = join(scratch(), "Sdk.xcframework");
  mkdirSync(join(dir, "ios-arm64"), { recursive: true });
  writeFileSync(join(dir, "ios-arm64", "libSdk.a"), "!<arch>");
  writeFileSync(join(dir, "Info.plist"), toPlist({ CFBundlePackageType: "XFWK", AvailableLibraries: [] }));
  expect(await signerOf(dir, "sdk.zip", scratch())).toBe(undefined);
  await execOrThrow(["/usr/bin/codesign", "-s", "-", dir], { echo: false });
  expect(await signerOf(dir, "sdk.zip", scratch())).toBe(undefined);
});
