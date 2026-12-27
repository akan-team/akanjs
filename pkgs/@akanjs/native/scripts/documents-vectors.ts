// The documents plugin where it needs no phone: the iPhone's store and saves over real files (test/ios/main.swift), and
// Android's saves that do not end over a file that fails halfway (test/android/InPlaceMain.kt). native-vectors.ts calls both.

import { join, resolve } from "node:path";
import { javaEnv, resolveJdk, resolveKotlin } from "../packages/cli/src/lib/toolchains.ts";

type Run = (cmd: string[], env?: Record<string, string>) => boolean;

const REPO = resolve(import.meta.dir, "..");
const PLUGIN = join(REPO, "plugins/documents");

export function swiftDocuments(run: Run, work: string): boolean {
  const exe = join(work, "swift-documents");
  const sources = [
    join(REPO, "native/ios/Sources/AkanNativeKeptFiles.swift"),
    join(PLUGIN, "ios/DocumentFile.swift"),
    join(PLUGIN, "ios/KeptDocuments.swift"),
    join(PLUGIN, "test/ios/main.swift"),
  ];
  return run(["xcrun", "swiftc", "-swift-version", "6", ...sources, "-o", exe]) && run([exe]);
}

export async function kotlinDocuments(run: Run, work: string): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const jar = join(work, "documents.jar");
  const sources = ["android/InPlace.kt", "test/android/InPlaceMain.kt"].map((file) => join(PLUGIN, file));
  return (
    run([kotlinc, "-nowarn", ...sources, "-d", jar], env) &&
    run([join(jdk.home, "bin", "java"), "-cp", `${jar}:${stdlib}`, "InPlaceMainKt"], env)
  );
}
