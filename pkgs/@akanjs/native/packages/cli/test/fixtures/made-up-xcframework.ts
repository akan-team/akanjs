import { fileEntry, writeZip } from "../../src/lib/apk.ts";
import { type PlistValue, toPlist } from "../../src/lib/plist.ts";

export interface MadeUpFramework {
  name: string;
  /** The .framework in it and its program, when named otherwise. */
  library?: string;
  /** Files below the .framework folder, for each part it has. */
  device: Record<string, string | Uint8Array>;
  simulator?: Record<string, string | Uint8Array>;
}

/** A ZIP as a vendor ships it: XCFrameworks in a folder, with a part for a Mac that no iOS app takes. */
export function madeUpXcframeworks(frameworks: MadeUpFramework[], folder = "Sdk/"): Uint8Array {
  const files = frameworks.flatMap(({ name, library = name, device, simulator }) => {
    const parts = [
      { id: "macos-arm64", platform: "macos", files: { [library]: "no part of an iOS app" } },
      { id: "ios-arm64", platform: "ios", files: device },
      ...(simulator
        ? [{ id: "ios-arm64_x86_64-simulator", platform: "ios", variant: "simulator", files: simulator }]
        : []),
    ];
    const libraries: PlistValue[] = parts.map(({ id, platform, ...part }) => ({
      LibraryIdentifier: id,
      LibraryPath: `${library}.framework`,
      SupportedArchitectures: ["arm64", ...(id.includes("x86_64") ? ["x86_64"] : [])],
      SupportedPlatform: platform,
      ...("variant" in part ? { SupportedPlatformVariant: part.variant ?? "" } : {}),
    }));
    const root = `${folder}${name}.xcframework`;
    return [
      { path: `${root}/Info.plist`, content: toPlist({ AvailableLibraries: libraries }) },
      ...parts.flatMap(({ id, files: inside }) =>
        Object.entries(inside).map(([path, content]) => ({
          path: `${root}/${id}/${library}.framework/${path}`,
          content,
        })),
      ),
    ];
  });
  return writeZip(
    files.map(({ path, content }) =>
      fileEntry(path, typeof content === "string" ? new TextEncoder().encode(content) : content, false),
    ),
  );
}
