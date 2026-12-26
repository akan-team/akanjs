import { afterEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { keepTree, packTree, type PinnedCommit } from "../src/lib/git-tree.ts";
import { buildSwiftPackages } from "../src/lib/swift-build.ts";
import { standInTools, type ToolAnswer } from "./fixtures/stand-in-tools.ts";

const GREETING = "https://git.example.com/Greeting.git";
const WORDS = "https://git.example.com/Words.git";
const BINARY = "https://ios.example.com/tones.zip";
const need = { url: GREETING, version: "1.0.0", products: ["Greeting"] };
const hashOf = (text: string | Uint8Array) => createHash("sha256").update(text).digest("hex");

const product = (name: string) => ({ name, targets: [name], type: { library: ["automatic"] } });
const MANIFESTS: Record<string, object> = {
  Greeting: {
    name: "Greeting",
    products: [product("Greeting")],
    //? The address of Words is spelled otherwise than in the lock.
    dependencies: [
      {
        sourceControl: [{ identity: "words", location: { remote: [{ urlString: "https://git.example.com/words" }] } }],
      },
    ],
    targets: [
      { name: "Greeting", type: "regular", dependencies: [{ product: ["Words", "words", null, null] }] },
      { name: "Tones", type: "binary", url: BINARY, checksum: hashOf("tones") },
    ],
  },
  Words: {
    name: "Words",
    products: [product("Words")],
    targets: [{ name: "Words", type: "regular" }],
  },
};
const FILES: Record<string, Record<string, string>> = {
  Greeting: { "Sources/Greeting/Greeting.swift": "import Words\npublic let greeting = words()\n" },
  Words: {
    "Sources/Words/Words.cpp": '#include "Words.h"\nint words() { return 1; }\n',
    "Sources/Words/include/Words.h": "int words();\n",
  },
};

interface Build {
  protocols: string | undefined;
  /** What each address leads to on this computer, with the versions found there. */
  mirrors: Record<string, string>;
  binaries: string[];
}

const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** Answers for Xcode, and puts there what a real build of these two packages leaves. */
function xcode({
  version = "Xcode 26.6\nBuild version 17G61\n",
  refusal,
}: { version?: string; refusal?: string } = {}) {
  const builds: Build[] = [];
  const works: string[] = [];
  standInTools((command, env): ToolAnswer | undefined => {
    if (command.includes("dump-package"))
      return { stdout: JSON.stringify(MANIFESTS[basename(command.at(-2) ?? "", ".git")]) };
    if (command[0] !== "xcodebuild") return undefined;
    if (command.includes("-version")) return { stdout: version };
    const derived = command[command.indexOf("-derivedDataPath") + 1] ?? "";
    const work = dirname(derived);
    const settings = readFileSync(join(work, "app", ".swiftpm", "configuration", "mirrors.json"), "utf8");
    const { object } = JSON.parse(settings) as { object: { original: string; mirror: string }[] };
    const tagsOf = (mirror: string) =>
      Bun.spawnSync(["git", "ls-remote", "--tags", "--refs", mirror]).stdout.toString();
    works.push(work);
    builds.push({
      protocols: env.GIT_ALLOW_PROTOCOL,
      mirrors: Object.fromEntries(
        object.map(({ original, mirror }) => [
          original,
          `${basename(mirror)} ${tagsOf(mirror).trim().split("/").at(-1)}`,
        ]),
      ),
      binaries: readdirSync(join(work, "cache", "artifacts")),
    });
    if (refusal) return { code: 65, stderr: refusal.replaceAll("WORK", work) };
    const products = join(derived, "Build", "Products", "Release-iphonesimulator");
    for (const name of ["AkanOutside.o", "Greeting.o", "Words.o"]) write(join(products, name), name);
    write(join(products, "Greeting.swiftmodule", "arm64.swiftmodule"), "module");
    write(join(products, "Greeting_Greeting.bundle", "words.txt"), "words");
    const maps = join(derived, "Build", "Intermediates.noindex", "GeneratedModuleMaps-iphonesimulator");
    const map = (name: string, line: string) =>
      write(join(maps, `${name}.modulemap`), `module ${name} {\n${line}\nexport *\n}`);
    map("Greeting", 'header "Greeting-Swift.h"');
    write(join(maps, "Greeting-Swift.h"), "// made by the compiler");
    map("Words", `umbrella "${work}/packages/checkouts/words/Sources/Words/include"`);
    map("Inner", `umbrella "${work}/packages/checkouts/Words/Sources/Inner/include"`);
    map("AkanOutside", 'header "AkanOutside-Swift.h"');
    return {};
  });
  return { builds, works };
}

async function kept() {
  const cache = mkdtempSync(join(tmpdir(), "akan-native-swift-build-"));
  const commits = await Promise.all(
    [GREETING, WORDS].map(async (url): Promise<PinnedCommit> => {
      const files = Object.entries(FILES[basename(url, ".git")] ?? {});
      const packed = packTree(
        files.map(([path, text]) => ({ path, mode: "100644" as const, bytes: new TextEncoder().encode(text) })),
      );
      const commit = { url, version: "1.0.0", revision: hashOf(url).slice(0, 40), sha256: hashOf(packed) };
      await keepTree(commit, packed, cache);
      return commit;
    }),
  );
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    return new Response("tones");
  }) as unknown as typeof fetch;
  const build = (needs = [need]) => buildSwiftPackages({ needs, commits }, false, cache, fetcher);
  return { cache, commits, asked, build };
}

describe.skipIf(process.platform === "win32")("packages that come as source", () => {
  afterEach(() => mock.restore());

  test("are built from the kept files alone, and the app gets what a compiler and a linker need", async () => {
    const { builds, works } = xcode();
    const { cache, asked, build } = await kept();
    const { names, search, link, bundles } = await build();
    expect(builds).toEqual([
      {
        protocols: "file",
        mirrors: { [GREETING]: "Greeting 1.0.0", "https://git.example.com/words": "words 1.0.0" },
        binaries: ["https___ios_example_com_tones_zip"],
      },
    ]);
    expect(asked).toEqual([BINARY]);
    const [key = ""] = readdirSync(join(cache, "built"));
    const at = (...parts: string[]) => join(cache, "built", key, ...parts);
    expect(names).toEqual(["Greeting", "Words"]);
    expect(search).toEqual([
      ...["-I", at("modules")],
      ...["-Xcc", `-fmodule-map-file=${at("maps", "Greeting.modulemap")}`],
      ...["-Xcc", `-fmodule-map-file=${at("maps", "Words.modulemap")}`],
      ...["-Xcc", `-I${at("headers", "Words")}`],
    ]);
    expect(link).toEqual([at("objects", "Greeting.o"), at("objects", "Words.o")]);
    expect(bundles).toEqual([at("bundles", "Greeting_Greeting.bundle")]);
    expect(readFileSync(at("maps", "Words.modulemap"), "utf8")).toContain('umbrella "../headers/Words"');
    expect(readFileSync(at("headers", "Words", "Words.h"), "utf8")).toBe("int words();\n");
    expect(works.filter(existsSync)).toEqual([]);
  });

  test("are built once for a lock and an Xcode, and again when a kept file was changed", async () => {
    const { builds } = xcode();
    const { build } = await kept();
    const { link } = await build();
    expect((await build()).link).toEqual(link);
    expect(builds).toHaveLength(1);
    writeFileSync(link[0] ?? "", "other code");
    expect((await build()).link).toEqual(link);
    expect(builds).toHaveLength(2);
    expect(readFileSync(link[0] ?? "", "utf8")).toBe("Greeting.o");
    const next = xcode({ version: "Xcode 27.0\nBuild version 18A1\n" });
    expect((await build()).link).not.toEqual(link);
    expect(next.builds).toHaveLength(1);
  });

  test("say why Xcode could not build them, and nothing of it is kept", async () => {
    const reason = `  dependency 'Words' in target 'Greeting' requires explicit declaration; reference the package in the target dependency with '.product(name: "Words", package: "words")'`;
    const { works } = xcode({
      refusal: `note: Using new build system\nxcodebuild: error: Could not resolve package dependencies:\n${reason}\nWORK/read/Greeting.swift:1:8: error: no such module 'Words'\nwarning: not this\n`,
    });
    const { cache, build } = await kept();
    const refused = String(await build().catch(String));
    expect(refused).toContain(
      `Xcode could not build https://git.example.com/Greeting 1.0.0:
  xcodebuild: error: Could not resolve package dependencies:
  ${reason}
  read/Greeting.swift:1:8: error: no such module 'Words'`,
    );
    expect(refused).not.toContain("not this");
    expect(readdirSync(join(cache, "built"))).toEqual([]);
    expect(works.filter(existsSync)).toEqual([]);
  });

  test("ask nothing of Xcode where there are none", async () => {
    const { builds } = xcode();
    const { build } = await kept();
    expect(await build([])).toEqual({ names: [], search: [], link: [], bundles: [] });
    expect(builds).toEqual([]);
  });
});
