// Builds an iOS app for the simulator with libraries akanjs does not know, made up here: a framework linked in, one
// beside the program, one without a part for the simulator, and a Swift package of source with C++ and Objective-C in
// it, which needs a second one. Then it looks into the app. No library is downloaded.
//
//   bun scripts/outside-library-ios.ts

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build } from "../packages/cli/src/api.ts";
import { defineConfig } from "../packages/cli/src/config.ts";
import { exec, execOrThrow } from "../packages/cli/src/lib/exec.ts";
import { IOS_MIN } from "../packages/cli/src/lib/ios-min.ts";
import { lockNativeLibraries } from "../packages/cli/src/lib/lock-libraries.ts";
import { iosCache } from "../packages/cli/src/lib/maven.ts";
import { iosPlugins } from "../packages/cli/src/lib/native-plugins.ts";
import { toPlist } from "../packages/cli/src/lib/plist.ts";
import { projectFromConfig } from "../packages/cli/src/lib/project.ts";
import { readPlist } from "../packages/cli/src/lib/xcframework.ts";
import { compileIosPlugins } from "../packages/cli/src/platforms/ios.ts";
import { madeUpCommit } from "../packages/cli/test/fixtures/made-up-repository.ts";
import { type MadeUpFramework, madeUpXcframeworks } from "../packages/cli/test/fixtures/made-up-xcframework.ts";

const work = mkdtempSync(join(tmpdir(), "akan-native-outside-library-ios-"));
process.env.AKAN_NATIVE_HOME = join(work, "home");
const appDir = join(work, "app");

function write(root: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

const problems: string[] = [];
const expected = (what: string, holds: boolean) => {
  console.info(`${holds ? "ok  " : "FAIL"} ${what}`);
  if (!holds) problems.push(what);
};

/** A framework with one class whose greeting comes from a category, which the linker drops without -ObjC. */
async function framework(name: string, dynamic: boolean, simulator = true): Promise<MadeUpFramework> {
  const dir = join(work, "library", name);
  const header = `#import <Foundation/Foundation.h>
@interface ${name}Greeter : NSObject
@end
@interface ${name}Greeter (Words)
- (NSString *)greeting;
@end
`;
  write(dir, {
    [`include/${name}/${name}.h`]: header,
    "greeter.m": `#import <${name}/${name}.h>\n@implementation ${name}Greeter\n@end\n`,
    "words.m": `#import <${name}/${name}.h>\n@implementation ${name}Greeter (Words)\n- (NSString *)greeting { return @"${name}"; }\n@end\n`,
  });
  const partFor = async (sdk: "iphoneos" | "iphonesimulator") => {
    const target = `arm64-apple-ios${IOS_MIN}${sdk === "iphoneos" ? "" : "-simulator"}`;
    const clang = ["xcrun", "--sdk", sdk, "clang", "-target", target, "-fobjc-arc", "-I", join(dir, "include")];
    const program = join(dir, `${name}-${sdk}`);
    const sources = ["greeter", "words"].map((file) => join(dir, `${file}.m`));
    if (dynamic) {
      const place = ["-install_name", `@rpath/${name}.framework/${name}`];
      await execOrThrow([...clang, "-dynamiclib", "-framework", "Foundation", ...place, ...sources, "-o", program], {
        echo: false,
      });
    } else {
      const objects = sources.map((source) => source.replace(/\.m$/, `-${sdk}.o`));
      for (const [i, source] of sources.entries())
        await execOrThrow([...clang, "-c", source, "-o", objects[i] ?? ""], { echo: false });
      await execOrThrow(["xcrun", "libtool", "-static", "-o", program, ...objects], { echo: false });
    }
    return {
      [name]: new Uint8Array(readFileSync(program)),
      [`Headers/${name}.h`]: header,
      "Modules/module.modulemap": `framework module ${name} {\n  umbrella header "${name}.h"\n  export *\n}\n`,
      "Info.plist": toPlist({
        CFBundleIdentifier: `org.example.${name}`,
        CFBundleExecutable: name,
        CFBundlePackageType: "FMWK",
      }),
      [`${name}.bundle/words.txt`]: "words",
      "PrivacyInfo.xcprivacy": toPlist({
        NSPrivacyTracking: false,
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
            NSPrivacyAccessedAPITypeReasons: [dynamic ? "1C8F.1" : "CA92.1"],
          },
        ],
      }),
    };
  };
  return {
    name,
    device: await partFor("iphoneos"),
    ...(simulator ? { simulator: await partFor("iphonesimulator") } : {}),
  };
}

const zips = new Map<string, Uint8Array>();
const plugin = (id: string, frameworks: MadeUpFramework[]) => {
  const url = `https://ios.example.com/${id}.zip`;
  const zip = madeUpXcframeworks(frameworks);
  zips.set(url, zip);
  const name = frameworks[0]?.name ?? "";
  const className = `${name}Plugin`;
  write(join(appDir, "native", id), {
    "native-plugin.json": JSON.stringify({
      id,
      apiVersion: 1,
      methods: ["greeting"],
      events: [],
      ios: {
        sources: ["ios/*.swift"],
        class: className,
        xcframeworks: [{ url, sha256: createHash("sha256").update(zip).digest("hex") }],
      },
    }),
    [`ios/${className}.swift`]: `import ${name}
final class ${className}: AkanNativePlugin {
    static let id = "${id}"
    init(context: AkanNativePluginContext) {}
    func handle(_ call: AkanNativeCall) { call.resolve(${name}Greeter().greeting()) }
}
`,
  });
};
plugin("linked", [await framework("Linked", false)]);
plugin("beside", [await framework("Beside", true)]);
plugin("phone", [await framework("Phone", false, false)]);

/** Git reads this address from the folder below, as long as it is told so; a build is not. */
const gitHost = "https://git.example.com/";
const gitSettings = join(work, "gitconfig");
writeFileSync(gitSettings, `[url "file://${join(work, "git")}/"]\n\tinsteadOf = ${gitHost}\n`);
const manifest = (name: string, dependencies: string, targets: string) => `// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "${name}",
  platforms: [.iOS(.v15)],
  products: [.library(name: "${name}", targets: ["${name}"])],
  dependencies: [${dependencies}],
  targets: [${targets}]
)
`;
await madeUpCommit(
  join(work, "git", "Words.git"),
  [
    { path: "Package.swift", text: manifest("Words", "", '.target(name: "Words")') },
    { path: "Sources/Words/Words.swift", text: 'public let greetingWord = "hello"\n' },
  ],
  "v2.1.0",
);
await madeUpCommit(
  join(work, "git", "Greeting"),
  [
    {
      path: "Package.swift",
      text: manifest(
        "Greeting",
        `.package(url: "${gitHost}Words.git", from: "2.0.0")`,
        `.target(name: "Greeting", dependencies: ["GreetingC", "Counting", "Words"], resources: [.process("PrivacyInfo.xcprivacy")]),
    .target(name: "GreetingC", publicHeadersPath: "Public"),
    .target(name: "Counting")`,
      ),
    },
    {
      path: "Sources/Greeting/Greeting.swift",
      text: `import Counting
import Foundation
import GreetingC
import Words
public func greeting() -> String {
    let manifest = Bundle.module.url(forResource: "PrivacyInfo", withExtension: "xcprivacy")
    return "\\(greetingWord) \\(GreetingObject().words()) \\(count_letters(greetingWord)) \\(manifest != nil)"
}
`,
    },
    { path: "Sources/Greeting/PrivacyInfo.xcprivacy", text: toPlist({ NSPrivacyTracking: false }) },
    {
      path: "Sources/GreetingC/GreetingObject.h",
      text: "#import <Foundation/Foundation.h>\n@interface GreetingObject : NSObject\n@end\n@interface GreetingObject (Words)\n- (NSString *)words;\n@end\n",
    },
    { path: "Sources/GreetingC/Public/GreetingObject.h", link: "../GreetingObject.h" },
    {
      path: "Sources/GreetingC/GreetingObject.m",
      text: '#import "GreetingObject.h"\n@implementation GreetingObject\n@end\n@implementation GreetingObject (Words)\n- (NSString *)words { return @"from Objective-C"; }\n@end\n',
    },
    {
      path: "Sources/Counting/include/module.modulemap",
      text: 'module Counting {\n  header "count.h"\n  export *\n}\n',
    },
    {
      path: "Sources/Counting/include/count.h",
      text: '#ifdef __cplusplus\nextern "C"\n#endif\nint count_letters(const char *text);\n',
    },
    {
      path: "Sources/Counting/count.cpp",
      text: '#include "count.h"\n#include <string>\nint count_letters(const char *text) { return (int)std::string(text).size(); }\n',
    },
  ],
  "1.4.0",
);
write(join(appDir, "native", "source"), {
  "native-plugin.json": JSON.stringify({
    id: "source",
    apiVersion: 1,
    methods: ["greeting"],
    events: [],
    ios: {
      sources: ["ios/*.swift"],
      class: "SourcePlugin",
      swiftPackages: [{ url: `${gitHost}Greeting`, version: "1.4.0", products: ["Greeting"] }],
    },
  }),
  "ios/SourcePlugin.swift": `import Greeting
import GreetingC
final class SourcePlugin: AkanNativePlugin {
    static let id = "source"
    init(context: AkanNativePluginContext) {}
    func handle(_ call: AkanNativeCall) { call.resolve(greeting() + GreetingObject().words()) }
}
`,
});
write(appDir, { "web/index.html": "<!doctype html><title>outside</title>" });

const config = defineConfig({
  app: { id: "org.example.outside", name: "Outside", version: "1.0.0" },
  web: { dir: "web" },
  plugins: ["./native/linked", "./native/beside", "./native/phone", "./native/source"],
});
const { plugins } = projectFromConfig(config, appDir);
const asked: string[] = [];
const answer = (input: string | URL | Request) => {
  const url = String(input);
  asked.push(url);
  return Promise.resolve(new Response(zips.get(url)?.slice().buffer ?? null, { status: zips.has(url) ? 200 : 404 }));
};
const fetcher = Object.assign(answer, { preconnect: fetch.preconnect });
process.env.GIT_CONFIG_GLOBAL = gitSettings;
const locked = await lockNativeLibraries({ appDir, targets: [plugins], fetcher });
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
expected("three frameworks are locked, each downloaded once", locked.ios?.binaries.length === 3 && asked.length === 3);

const packages = locked.ios?.packages.map(({ url, version, isSource }) => `${url} ${version} ${isSource}`);
expected(
  "source: locked with the package it needs, whose version is the newest it takes",
  packages?.join() === `${gitHost}Greeting 1.4.0 true,${gitHost}Words.git 2.1.0 true`,
);

const outDir = join(work, "out");
const buildApp = () => build({ appDir, config, platform: "ios", profile: "debug", outDir, envFiles: false });
const { artifacts } = await buildApp();
const app = artifacts.find(({ kind }) => kind === "app")?.path ?? "";
const text = (path: string) => readFileSync(join(app, path), "utf8");
const links = await execOrThrow(["xcrun", "otool", "-L", join(app, "outside")], { echo: false });
expected(
  "beside: in Frameworks, without what only compilers read",
  readdirSync(join(app, "Frameworks")).join() === "Beside.framework" &&
    !existsSync(join(app, "Frameworks/Beside.framework/Headers")) &&
    !existsSync(join(app, "Frameworks/Beside.framework/Modules")),
);
expected("beside: the program asks for it", links.stdout.includes("@rpath/Beside.framework/Beside"));
const symbols = await execOrThrow(["xcrun", "nm", join(app, "outside")], { echo: false });
expected("linked: in the program, its category too", symbols.stdout.includes("-[LinkedGreeter(Words) greeting]"));
expected("linked: its resources beside the program", text("Linked.bundle/words.txt") === "words");
const privacy = JSON.stringify(readPlist(new Uint8Array(readFileSync(join(app, "PrivacyInfo.xcprivacy")))));
expected(
  "source: Swift, Objective-C and C++ in the program, its resources beside it",
  ["-[GreetingObject(Words) words]", "_count_letters", "$s8Greeting8greetingSSyF"].every((name) =>
    symbols.stdout.includes(name),
  ) && existsSync(join(app, "Greeting_Greeting.bundle", "PrivacyInfo.xcprivacy")),
);
expected(
  "the privacy manifest names the linked one's reason",
  privacy.includes("CA92.1") && !privacy.includes("1C8F.1"),
);
const signed = await exec(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], { echo: false });
expected("the signature of the app and its framework holds", signed.code === 0);
const { plugins: declared } = JSON.parse(text("boot.json")) as { plugins: object };
expected("phone: left out in the simulator", Object.keys(declared).sort().join() === "beside,linked,source");
const licenses = JSON.parse(text("app/akan-native-licenses.json")) as { libraries: { name: string }[] };
expected("the licence list names what the app holds", licenses.libraries.length === 4);
const compiled = await compileIosPlugins(iosPlugins(plugins), appDir);
if (compiled.code !== 0) console.info(compiled.stderr);
expected("phone: compiles for the iPhone", compiled.code === 0);

const built = () => readdirSync(join(iosCache(), "built"));
expected("source: built once for the simulator and once for the iPhone", built().length === 2);
await buildApp();
expected("source: not built again", built().length === 2);

const files = join(iosCache(), "files");
const kept =
  readdirSync(files, { recursive: true, encoding: "utf8" }).find((name) => name.endsWith("beside.zip")) ?? "";
const bytes = readFileSync(join(files, kept));
bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 1;
writeFileSync(join(files, kept), bytes);
const refused = await buildApp().then(() => "", String);
expected(
  "a changed file stops the build with its name",
  refused.includes("https://ios.example.com/beside.zip changed in the cache"),
);
if (problems.length) process.exit(1);
