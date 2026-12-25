import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeNativeBoot } from "./boot.ts";
import type { WebPages } from "./html.ts";
import type { NativePlatform } from "./native-plugins.ts";
import type { BuildContext } from "./prepare.ts";
import { updatesResource, writePhoneUpdates } from "./updates.ts";

/** The web files' documents, over the copies the web build made. */
export function writePages(dir: string, pages: WebPages): void {
  for (const [path, html] of Object.entries(pages)) writeFileSync(join(dir, path), html);
}

export function writeAppPayload(
  ctx: BuildContext,
  platform: NativePlatform,
  { root, data }: { root: string; data: string },
): void {
  const { config } = ctx.project;
  cpSync(ctx.webDir, join(root, "app"), { recursive: true });
  writePages(join(root, "app"), ctx.pages);
  mkdirSync(data, { recursive: true });
  const boot = makeNativeBoot(ctx, platform);
  writeFileSync(join(data, "boot.json"), JSON.stringify(boot));
  if (config.updates) {
    if (platform === "ios" || platform === "android")
      writePhoneUpdates({
        updatesJson: join(data, "updates.json"),
        outDir: ctx.outDir,
        updates: config.updates,
        app: config.app,
        platform,
        nativeApi: boot.nativeApi,
        dev: ctx.dev,
      });
    else
      writeFileSync(
        join(data, "updates.json"),
        updatesResource(config.updates, config.app, platform, boot.nativeApi, ctx.dev),
      );
  }
  writeFileSync(join(data, "env.runtime.json"), JSON.stringify(ctx.env, null, 2));
}
