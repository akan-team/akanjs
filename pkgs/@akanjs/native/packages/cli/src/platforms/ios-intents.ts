import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import type { PlistValue } from "../lib/plist.ts";

//? What Xcode passes as -const-gather-protocols-file: the conformances whose constant values App Intents reads.
const INTENT_PROTOCOLS = [
  "AppIntent",
  "SetValueIntent",
  "AppEntity",
  "TransientEntity",
  "AppEnum",
  "EntityQuery",
  "DynamicOptionsProvider",
  "AppShortcutsProvider",
  "AppIntentsPackage",
  "ControlConfigurationIntent",
  "WidgetConfigurationIntent",
];

export function constValueFlags(gen: string, constValues: string): string[] {
  const protocols = join(gen, "const_extract_protocols.json");
  writeFileSync(protocols, JSON.stringify(INTENT_PROTOCOLS));
  return [
    "-emit-const-values-path",
    constValues,
    "-Xfrontend",
    "-const-gather-protocols-file",
    "-Xfrontend",
    protocols,
  ];
}

export interface IntentsMetadataInput {
  /** The bundle with the module's executable: the app, or an extension. */
  bundle: string;
  module: string;
  /** The executable's name in the bundle. Default the module's. */
  executable?: string;
  gen: string;
  sdk: string;
  target: string;
  /** The app's Info.plist base. */
  appInfo: Record<string, PlistValue>;
  sources: string[];
  constValues: string;
  /** The bundle brings its App Shortcuts' phrases in the app's languages. */
  phrases?: boolean;
}

//? Without Metadata.appintents in the bundle the system cannot run a button's, a control's or a shortcut's intent:
//? Xcode writes it with this tool from the compiler's constant values, and so does this build.
export async function intentsMetadata(input: IntentsMetadataInput) {
  const sourceList = join(input.gen, "sources.txt");
  const constList = join(input.gen, "constvalues.txt");
  writeFileSync(sourceList, `${input.sources.join("\n")}\n`);
  writeFileSync(constList, `${input.constValues}\n`);
  const swiftc = (await execOrThrow(["xcrun", "--find", "swiftc"], { echo: false })).stdout.trim();
  const toolchain = swiftc.replace(/\/usr\/bin\/swiftc$/, "");
  const xcodeBuild =
    typeof input.appInfo.DTXcodeBuild === "string"
      ? input.appInfo.DTXcodeBuild
      : (/Build version (\S+)/.exec((await execOrThrow(["xcodebuild", "-version"], { echo: false })).stdout)?.[1] ??
        "");
  await execOrThrow(
    [
      "xcrun",
      "appintentsmetadataprocessor",
      "--output",
      input.bundle,
      "--toolchain-dir",
      toolchain,
      "--module-name",
      input.module,
      "--sdk-root",
      input.sdk,
      "--xcode-version",
      xcodeBuild,
      "--platform-family",
      "iOS",
      "--deployment-target",
      String(input.appInfo.MinimumOSVersion),
      "--target-triple",
      input.target,
      "--binary-file",
      join(input.bundle, input.executable ?? input.module),
      "--source-file-list",
      sourceList,
      "--swift-const-vals-list",
      constList,
      "--compile-time-extraction",
      "--deployment-aware-processing",
      ...(input.phrases ? [] : ["--no-app-shortcuts-localization"]),
    ],
    { echo: false },
  );
}
