import { afterEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { unpackTree } from "../src/lib/git-tree.ts";
import { lockIos } from "../src/lib/lock-ios.ts";
import type { ResolvedPlugin } from "../src/lib/project.ts";
import type { SwiftPackageNeed } from "../src/lib/swift-needs.ts";
import { resolveSwiftPackages } from "../src/lib/swift-packages.ts";
import { madeUpCommit } from "./fixtures/made-up-repository.ts";
import { madeUpXcframeworks } from "./fixtures/made-up-xcframework.ts";
import { codesign, standInTools, type ToolAnswer, type ToolEnv } from "./fixtures/stand-in-tools.ts";

const SDK = "https://git.example.com/Sdk.git";
const WORDS = "https://git.example.com/Words";
const BINARY = "https://ios.example.com/sdk.zip";
const zip = madeUpXcframeworks([{ name: "SdkBinary", device: { SdkBinary: "!<arch>" } }]);
const sha256 = createHash("sha256").update(zip).digest("hex");
const commits = { sdk: "1".repeat(40), words: "2".repeat(40) };
const need: SwiftPackageNeed = { url: SDK, version: "1.0.0", products: ["Sdk"] };

/** What Xcode's package manager said of Sdk, which needs Words and brings a binary, as far as the lock reads it. */
const MANIFESTS: Record<string, object> = {
  Sdk: {
    name: "Sdk",
    platforms: [],
    products: [{ name: "Sdk", settings: [], targets: ["Sdk"], type: { library: ["automatic"] } }],
    dependencies: [{ sourceControl: [{ identity: "words", location: { remote: [{ urlString: WORDS }] } }] }],
    targets: [
      {
        name: "Sdk",
        type: "regular",
        resources: [],
        dependencies: [{ product: ["Words", "Words", null, null] }, { byName: ["SdkBinary", null] }],
        settings: [{ kind: { linkedFramework: { _0: "MapKit" } }, tool: "linker" }],
      },
      { name: "SdkBinary", type: "binary", checksum: sha256, url: BINARY, dependencies: [], settings: [] },
    ],
  },
  Words: {
    name: "Words",
    platforms: [],
    products: [{ name: "Words", settings: [], targets: ["Words"], type: { library: ["automatic"] } }],
    dependencies: [],
    targets: [{ name: "Words", type: "regular", resources: [], dependencies: [], settings: [] }],
  },
};

interface Asked {
  command: string[];
  env: ToolEnv;
}

interface Answers {
  words?: object;
  refusal?: ToolAnswer;
  /** Repositories made for the test, in place of packages without code of their own. */
  made?: { path: string; sdk: string; words: string };
  manifests?: typeof MANIFESTS;
}

function packageManager({ words = { version: "1.4.0" }, refusal, made, manifests = MANIFESTS }: Answers = {}) {
  const asked: Asked[] = [];
  const seen: { manifest: string; pins?: string } = { manifest: "" };
  const checkout = (dir: string, name: string) => {
    if (made) return join(made.path, name);
    const path = join(dir, ".build", "checkouts", name);
    mkdirSync(join(path, "Sources", name), { recursive: true });
    writeFileSync(join(path, "Sources", name, `${name}.swift`), "import Foundation\n");
    if (name === "Words") writeFileSync(join(path, "LICENSE"), "Permission is hereby granted, free of charge\n");
    return path;
  };
  standInTools((command, env) => {
    const tool = basename(command[0] ?? "");
    if (tool === "tar") return {};
    if (tool === "codesign") return codesign(command, { by: "nobody" });
    if (tool !== "xcrun") return undefined;
    asked.push({ command, env });
    const place = (flag: string) => command[command.indexOf(flag) + 1] ?? "";
    const dir = place("--package-path");
    if (command.includes("dump-package")) return { stdout: JSON.stringify(manifests[basename(dir)]) };
    const pinFile = join(dir, "Package.resolved");
    if (command.includes("resolve")) {
      seen.manifest = readFileSync(join(dir, "Package.swift"), "utf8");
      if (refusal) return refusal;
      seen.pins = existsSync(pinFile) ? readFileSync(pinFile, "utf8") : undefined;
      const kind = "remoteSourceControl";
      const pins = [
        { identity: "sdk", kind, location: SDK, state: { revision: made?.sdk ?? commits.sdk, version: "1.0.0" } },
        { identity: "words", kind, location: WORDS, state: { revision: made?.words ?? commits.words, ...words } },
      ];
      writeFileSync(pinFile, JSON.stringify({ pins, version: 2 }));
      const artifacts = join(place("--cache-path"), "artifacts");
      mkdirSync(artifacts, { recursive: true });
      writeFileSync(join(artifacts, "https___ios_example_com_sdk_zip"), zip);
      return {};
    }
    const wordsTree = { identity: "words", url: WORDS, path: checkout(dir, "Words"), dependencies: [] };
    const sdkTree = { identity: "sdk", url: SDK, path: checkout(dir, "Sdk"), dependencies: [wordsTree] };
    return { stdout: JSON.stringify({ identity: "app", dependencies: [sdkTree, wordsTree] }) };
  });
  return { asked, seen };
}

const folder = () => mkdtempSync(join(tmpdir(), "akan-native-swift-resolve-"));

describe("the packages of a lock", () => {
  afterEach(() => mock.restore());

  test("come with what they need in turn, each by its version's commit, and a later run starts from those", async () => {
    const { seen } = packageManager();
    const cache = folder();
    const twice = [need, { ...need, url: SDK.slice(0, -4) }];
    const { packages, products } = await resolveSwiftPackages(twice, {}, cache);
    expect(packages).toEqual({
      [SDK]: { version: "1.0.0", revision: commits.sdk },
      [WORDS]: {
        version: "1.4.0",
        revision: commits.words,
        licenses: [{ name: "MIT", url: WORDS }],
      },
    });
    expect([...products.values()]).toEqual([
      expect.objectContaining({
        packages: [SDK, WORDS],
        binaries: [{ url: BINARY, sha256 }],
        sources: [],
        frameworks: ["MapKit"],
      }),
    ]);
    expect(seen.manifest).toContain(`.package(url: "${SDK}", exact: "1.0.0"),`);
    expect(seen.manifest.match(/\.package\(/g)).toHaveLength(1);
    expect(seen.pins).toBe(undefined);
    await resolveSwiftPackages([need], packages, cache);
    expect(JSON.parse(seen.pins ?? "").pins).toEqual([
      expect.objectContaining({ location: SDK, state: { version: "1.0.0", revision: commits.sdk } }),
      expect.objectContaining({ location: WORDS, state: { version: "1.4.0", revision: commits.words } }),
    ]);
  });

  test("are read by commands that know no more of the environment than they need", async () => {
    const { asked } = packageManager();
    const { MADE_UP_SECRET, HTTPS_PROXY } = process.env;
    Object.assign(process.env, { MADE_UP_SECRET: "told", HTTPS_PROXY: "http://proxy.example.com" });
    try {
      await resolveSwiftPackages([need], {}, folder());
    } finally {
      for (const [name, value] of Object.entries({ MADE_UP_SECRET, HTTPS_PROXY }))
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
    const known = asked.map(({ command, env }) => [
      command.at(-1) === "dump-package",
      env.MADE_UP_SECRET,
      env.HTTPS_PROXY,
      env.PATH === process.env.PATH,
    ]);
    const [proxy, none] = ["http://proxy.example.com", undefined];
    expect(known).toEqual([
      [false, none, proxy, true],
      [false, none, proxy, true],
      [true, none, none, true],
      [true, none, none, true],
    ]);
  });

  test("stop where one has no version, or two are asked for", async () => {
    packageManager({ words: { branch: "main" } });
    expect(await resolveSwiftPackages([need], {}, folder()).catch(String)).toContain(
      `${WORDS} is asked for by a branch or a commit, and needs a version`,
    );
    const { asked } = packageManager();
    expect(await resolveSwiftPackages([need, { ...need, version: "2.0.0" }], {}, folder()).catch(String)).toContain(
      "is asked for as 1.0.0 and 2.0.0, and an app can have one version of it",
    );
    expect(asked).toEqual([]);
  });

  test("say what the package manager says of one that cannot be had", async () => {
    const reason = `Dependencies could not be resolved because no versions of 'sdk' match the requirement 9.0.0 and root depends on 'sdk' 9.0.0.`;
    const stderr = `Fetching ${SDK}\nFetched ${SDK} from cache (0.08s)\nComputing version for ${SDK}\nerror: ${reason}\n`;
    packageManager({ refusal: { code: 1, stderr } });
    const refused = await resolveSwiftPackages([{ ...need, version: "9.0.0" }], {}, folder()).catch(String);
    expect(refused).toContain(`the Swift packages could not be resolved: ${reason}`);
    expect(refused).not.toContain("Fetching");
  });

  test("keep the files of their commits where one has code of its own, and none that Xcode cannot build", async () => {
    const path = folder();
    const made = {
      path,
      sdk: await madeUpCommit(join(path, "Sdk"), [{ path: "Sources/Sdk/Sdk.swift", text: "import Words\n" }]),
      words: await madeUpCommit(join(path, "Words"), [
        { path: "Sources/Words/Words.cpp", text: "int words() { return 1; }\n" },
        { path: "Sources/Words/include/Words.h", text: "int words();\n" },
      ]),
    };
    packageManager({ made });
    const cache = folder();
    const { packages, products } = await resolveSwiftPackages([need], {}, cache);
    expect([...products.values()]).toEqual([
      expect.objectContaining({ sources: [SDK, WORDS], frameworks: ["MapKit"], libraries: ["c++"] }),
    ]);
    const filesOf = (url: string) => {
      const [file = ""] = new Bun.Glob(`files/${packages[url]?.sha256}/*`).scanSync({ cwd: cache, absolute: true });
      return unpackTree(new Uint8Array(readFileSync(file)), url).map((one) => one.path);
    };
    expect(filesOf(SDK)).toEqual(["Sources/Sdk/Sdk.swift"]);
    expect(filesOf(WORDS)).toEqual(["Sources/Words/Words.cpp", "Sources/Words/include/Words.h"]);

    const plugged = { ...MANIFESTS.Words, targets: [{ name: "Words", type: "regular", pluginUsages: [{}] }] };
    packageManager({ made, manifests: { ...MANIFESTS, Words: plugged } });
    expect(await resolveSwiftPackages([need], {}, folder()).catch(String)).toContain(
      `cannot be built for an app: Words of ${WORDS} runs a program of its own while it is built`,
    );
  });

  test("bring binaries that are kept from the package manager's download, and none of another commit", async () => {
    packageManager();
    const ios = { sources: [], class: "", swiftPackages: [need] };
    const sdk: ResolvedPlugin = {
      spec: "sdk",
      dir: "",
      manifest: { id: "sdk", apiVersion: 1, methods: [], events: [], ios },
    };
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const options = { targets: [[sdk]], cache: folder(), fetcher, acceptSigner: false, canLockIos: async () => true };
    const { lock } = await lockIos({ ...options, before: undefined });
    expect(lock?.binaries[BINARY]).toEqual({
      sha256,
      size: zip.length,
      frameworks: [{ name: "SdkBinary", linkage: "static", simulator: false }],
    });
    expect(Object.values(lock?.products ?? {})).toEqual([
      { packages: [SDK, WORDS], binaries: [BINARY], frameworks: ["MapKit"] },
    ]);
    expect(asked).toEqual([]);
    const other = { version: "1.0.0", revision: "3".repeat(40) };
    const before = lock && { ...lock, packages: { ...lock.packages, [SDK]: other } };
    expect(String(await lockIos({ ...options, before }).catch(String))).toContain(
      `${SDK} 1.0.0 is not the commit that was locked`,
    );
  });
});
