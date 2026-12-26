// Checks the `icon` and `splash` of a native config.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { AkanNativeConfig } from "../config.ts";

const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

export function checkIconAndSplash(raw: AkanNativeConfig, appDir: string, problems: string[]) {
  const png = (what: string, path: unknown) => {
    if (typeof path !== "string" || !path.toLowerCase().endsWith(".png"))
      problems.push(`${what} must be a path to a .png file (got ${JSON.stringify(path)})`);
    else if (!existsSync(resolve(appDir, path))) problems.push(`${what}: ${resolve(appDir, path)} not found`);
  };
  const color = (what: string, value: unknown) => {
    if (typeof value !== "string" || !COLOR.test(value))
      problems.push(`${what} must be a color like "#1a2b3c" (got ${JSON.stringify(value)})`);
  };
  if (raw.icon !== undefined) {
    if (typeof raw.icon === "string") png("icon", raw.icon);
    else if (raw.icon && typeof raw.icon === "object") {
      png("icon.image", raw.icon.image);
      if (raw.icon.backgroundColor !== undefined) color("icon.backgroundColor", raw.icon.backgroundColor);
    } else problems.push(`icon must be a .png path or { image, backgroundColor } (got ${JSON.stringify(raw.icon)})`);
  }
  const splash = raw.splash;
  if (splash === undefined) return;
  if (!splash || typeof splash !== "object") return void problems.push("splash must be an object");
  const bg = splash.backgroundColor;
  if (bg !== undefined) {
    if (bg && typeof bg === "object") {
      color("splash.backgroundColor.light", bg.light);
      color("splash.backgroundColor.dark", bg.dark);
    } else color("splash.backgroundColor", bg);
  }
  if (splash.image !== undefined) png("splash.image", splash.image);
  if (splash.autoHide !== undefined && typeof splash.autoHide !== "boolean")
    problems.push("splash.autoHide must be true or false");
  if (
    splash.timeout !== undefined &&
    (typeof splash.timeout !== "number" || !(splash.timeout > 0) || splash.timeout > 60_000)
  ) {
    problems.push("splash.timeout must be a number of milliseconds between 1 and 60000");
  }
}
