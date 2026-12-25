import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execOrThrow } from "../src/lib/exec.ts";
import { hasSwift, resolveSwiftPackages } from "../src/lib/swift-packages.ts";

const canResolve = await hasSwift();

async function madeUpRepository(folder: string) {
  const dir = join(folder, "Sdk");
  mkdirSync(dir, { recursive: true });
  const git = async (...args: string[]) => {
    const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
    return (await execOrThrow(["git", "-C", dir, ...who, ...args], { echo: false })).stdout.trim();
  };
  const commit = async (checksum: string) => {
    writeFileSync(
      join(dir, "Package.swift"),
      `// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "Sdk",
  products: [.library(name: "Sdk", targets: ["Sdk"])],
  targets: [.binaryTarget(name: "Sdk", url: "https://ios.example.com/Sdk.zip", checksum: "${checksum}")]
)
`,
    );
    await git("add", "-A");
    await git("commit", "-q", "-m", "a version");
    return await git("rev-parse", "HEAD");
  };
  await git("init", "-q");
  const tagged = await commit("a".repeat(64));
  await git("tag", "-a", "v1.0.0", "-m", "1.0.0");
  return { url: `file://${dir}`, tagged, untagged: await commit("b".repeat(64)) };
}

test.skipIf(!canResolve)(
  "a commit in the lock that the version's tag does not name stops the command",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "akan-native-swift-packages-"));
    const { url, tagged, untagged } = await madeUpRepository(folder);
    const resolve = (revision?: string) =>
      resolveSwiftPackages(
        [{ url, version: "1.0.0", products: ["Sdk"] }],
        revision ? { [url]: { version: "1.0.0", revision } } : {},
        join(folder, "cache"),
      );
    expect((await resolve()).packages[url]).toEqual({ version: "1.0.0", revision: tagged });
    expect((await resolve(tagged)).packages[url]?.revision).toBe(tagged);
    expect(await resolve(untagged).then(({ products }) => [...products.values()][0]?.binaries, String)).toContain(
      "is not the commit its tag names",
    );
  },
  120_000,
);
