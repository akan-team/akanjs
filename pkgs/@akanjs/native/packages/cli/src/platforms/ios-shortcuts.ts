import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ShortcutConfig } from "../config.ts";
import { execOrThrow } from "../lib/exec.ts";
import { shortcutImages, shortcutIntents, shortcutStrings, spokenShortcuts } from "../lib/ios-shortcuts.ts";
import { log } from "../lib/log.ts";
import { type BuildContext, iosAppId } from "../lib/prepare.ts";
import { builtShortcuts } from "../lib/shortcuts.ts";
import { constValueFlags, intentsMetadata, type IntentsMetadataInput } from "./ios-intents.ts";

export interface IosShortcuts {
  entries: readonly ShortcutConfig[];
  /** The generated App Intents: none for an app whose shortcuts have no phrases. */
  sources: string[];
  /** What the compiler is asked for beside the program: the values Apple's tool reads the phrases from. */
  flags: string[];
  constValues: string;
}

/** Before the compiler runs. */
export function prepareIosShortcuts({ project }: BuildContext, gen: string, obj: string): IosShortcuts {
  const entries = builtShortcuts(project);
  const constValues = join(obj, "app.swiftconstvalues");
  if (!spokenShortcuts(entries).length) return { entries, sources: [], flags: [], constValues };
  const source = join(gen, "AkanAppShortcuts.swift");
  writeFileSync(source, shortcutIntents(entries, project.config.app.locales));
  //? The values come from a whole-module compile only, which a debug build is not otherwise.
  const flags = ["-whole-module-optimization", ...constValueFlags(gen, constValues)];
  return { entries, sources: [source], flags, constValues };
}

/** Into the app's bundle, once it holds its Info.plist and the app's own files. */
export async function bundleIosShortcuts(
  ctx: BuildContext,
  { entries, sources, constValues }: IosShortcuts,
  build: Omit<IntentsMetadataInput, "sources" | "constValues" | "phrases">,
): Promise<void> {
  const { bundle, gen } = build;
  const { appDir, config } = ctx.project;
  for (const [name, image] of shortcutImages(entries, appDir)) writeFileSync(join(bundle, name), image);
  for (const [name, text] of shortcutStrings(entries, config.app.locales)) {
    const path = join(bundle, name);
    if (existsSync(path)) {
      log.warn(`the app brings its own ${name}: translate the titles of its shortcuts there`);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  if (!sources.length) return;
  log.step("App Shortcuts: what Siri and Spotlight know");
  await intentsMetadata({ ...build, sources, constValues, phrases: true });
  await execOrThrow(
    [
      "xcrun",
      "appintentsnltrainingprocessor",
      "--infoplist-path",
      join(bundle, "Info.plist"),
      "--temp-dir-path",
      join(gen, "app-shortcuts"),
      "--bundle-id",
      iosAppId(ctx),
      "--product-path",
      bundle,
      "--extracted-metadata-path",
      join(bundle, "Metadata.appintents"),
      "--archive-ssu-assets",
    ],
    { echo: false },
  );
}
