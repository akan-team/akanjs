import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockIos } from "../src/lib/lock-ios.ts";
import { hasSwift, resolveSwiftPackages } from "../src/lib/swift-packages.ts";
import { madeUpCommit, type MadeUpFile } from "./fixtures/made-up-repository.ts";

const canResolve = await hasSwift();

const manifest = (library = "", target = "", more = "") => `// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "Sdk",
  products: [.library(name: Context.environment["MADE_UP_SECRET"] ?? "Sdk"${library}, targets: ["Sdk"])],
  targets: [.target(name: "Sdk"${target})${more}]
)
`;
const sdk = (answer: number, text = manifest()): MadeUpFile[] => [
  { path: "Package.swift", text },
  { path: "Sources/Sdk/Sdk.swift", text: `public let answer = ${answer}\n` },
];

async function madeUpSdk(folder: string) {
  const dir = join(folder, "Sdk");
  const tagged = await madeUpCommit(dir, sdk(1), "v1.0.0");
  return { url: `file://${dir}`, tagged, untagged: await madeUpCommit(dir, sdk(2)) };
}

test.skipIf(!canResolve)(
  "a package's manifest gets no more of the environment than the tools need",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "akan-native-swift-environment-"));
    const { url } = await madeUpSdk(folder);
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
    const { url, tagged, untagged } = await madeUpSdk(folder);
    const need = { url, version: "1.0.0", products: ["Sdk"] };
    const cache = join(folder, "cache");
    const { packages } = await resolveSwiftPackages([need], {}, cache);
    const [address = ""] = Object.keys(packages);
    expect(packages).toEqual({
      [address]: { version: "1.0.0", revision: tagged, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string },
    });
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

test.skipIf(!canResolve)(
  "source that runs a program while it is built, or that is no part of the app's program, is refused by name",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "akan-native-swift-sources-"));
    const plugin = `, .plugin(name: "Gen", capability: .buildTool(), dependencies: [])`;
    const refused = {
      plugin: [manifest("", `, plugins: ["Gen"]`, plugin), "runs a program of its own while it is built"],
      dynamic: [manifest(", type: .dynamic"), "is a dynamic library"],
    };
    for (const [name, [text = "", reason = ""]] of Object.entries(refused)) {
      const dir = join(folder, name);
      const swift = { path: "Plugins/Gen/Gen.swift", text: "" };
      await madeUpCommit(dir, [...sdk(1, text), ...(name === "plugin" ? [swift] : [])], "1.0.0");
      const need = { url: `file://${dir}`, version: "1.0.0", products: ["Sdk"] };
      const said = await resolveSwiftPackages([need], {}, join(folder, "cache")).then(() => "locked", String);
      expect(said).toContain(`${dir} 1.0.0 Sdk cannot be built for an app: Sdk`);
      expect(said).toContain(reason);
    }
  },
  120_000,
);
