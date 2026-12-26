import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execOrThrow } from "../src/lib/exec.ts";
import { lockIos } from "../src/lib/lock-ios.ts";
import { hasSwift, resolveSwiftPackages } from "../src/lib/swift-packages.ts";

const canResolve = await hasSwift();

async function madeUpRepository(folder: string) {
  const dir = join(folder, "Sdk");
  mkdirSync(dir, { recursive: true });
  const git = async (...args: string[]) => {
    const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
    return (await execOrThrow(["git", "-C", dir, ...who, ...args], { echo: false })).stdout.trim();
  };
  mkdirSync(join(dir, "Sources", "Sdk"), { recursive: true });
  const commit = async (answer: number) => {
    writeFileSync(join(dir, "Sources", "Sdk", "Sdk.swift"), `public let answer = ${answer}\n`);
    writeFileSync(
      join(dir, "Package.swift"),
      `// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "Sdk",
  products: [.library(name: Context.environment["MADE_UP_SECRET"] ?? "Sdk", targets: ["Sdk"])],
  targets: [.target(name: "Sdk")]
)
`,
    );
    await git("add", "-A");
    await git("commit", "-q", "-m", "a version");
    return await git("rev-parse", "HEAD");
  };
  await git("init", "-q");
  const tagged = await commit(1);
  await git("tag", "-a", "v1.0.0", "-m", "1.0.0");
  return { url: `file://${dir}`, tagged, untagged: await commit(2) };
}

test.skipIf(!canResolve)(
  "a package's manifest gets no more of the environment than the tools need",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "akan-native-swift-environment-"));
    const { url } = await madeUpRepository(folder);
    process.env.MADE_UP_SECRET = "Told";
    try {
      const need = { url, version: "1.0.0", products: ["Sdk"] };
      const { products } = await resolveSwiftPackages([need], {}, join(folder, "cache"));
      expect(products.size).toBe(1);
    } finally {
      delete process.env.MADE_UP_SECRET;
    }
  },
  120_000,
);

test.skipIf(!canResolve)(
  "a commit in the lock other than the one its version's tag names stops the command, and so does an address without https",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "akan-native-swift-packages-"));
    const { url, tagged, untagged } = await madeUpRepository(folder);
    const need = { url, version: "1.0.0", products: ["Sdk"] };
    const cache = join(folder, "cache");
    const { packages } = await resolveSwiftPackages([need], {}, cache);
    const [address = ""] = Object.keys(packages);
    expect(packages).toEqual({ [address]: { version: "1.0.0", revision: tagged } });
    const lock = (revision: string) =>
      lockIos({
        targets: [
          [
            {
              spec: "sdk",
              dir: "",
              manifest: {
                id: "sdk",
                apiVersion: 1,
                methods: [],
                events: [],
                ios: { sources: [], class: "", swiftPackages: [need] },
              },
            },
          ],
        ],
        before: { packages: { [address]: { version: "1.0.0", revision } }, products: {}, binaries: {} },
        cache,
        fetcher: fetch,
        acceptSigner: false,
        canLockIos: async () => true,
      }).then(() => "locked", String);
    expect(await lock(untagged)).toContain(
      `is not the commit that was locked\n  locked ${untagged}\n  now    ${tagged}`,
    );
    expect(await lock(tagged)).toContain("is taken from an https address only");
  },
  120_000,
);
