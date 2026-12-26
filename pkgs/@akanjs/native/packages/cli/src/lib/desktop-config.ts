// What the config's `desktop` section says, checked before anything is built.

import { isServerOriginPattern, parseServerOrigin } from "../../../core/src/serverOrigin.ts";
import type { AkanNativeConfig } from "../config.ts";
import { checkMsix } from "./msix.ts";

const isOrigin = (text: unknown) =>
  typeof text === "string" &&
  (isServerOriginPattern(text) || (!text.includes("*") && parseServerOrigin(text) === text));

function checkServerOrigins(origins: unknown, problems: string[]): void {
  if (!Array.isArray(origins) || !origins.every(isOrigin))
    problems.push(
      `desktop.serverOrigins must list origins such as "https://api.example.com" or "https://*.example.com" (got ${JSON.stringify(origins)})`,
    );
}

export function checkDesktop(desktop: AkanNativeConfig["desktop"], problems: string[]): void {
  if (desktop?.quitOnLastWindowClosed !== undefined && typeof desktop.quitOnLastWindowClosed !== "boolean") {
    problems.push("desktop.quitOnLastWindowClosed must be a boolean");
  }
  const recovery = desktop?.recovery;
  if (recovery !== undefined && recovery !== "errorPage" && recovery !== "reload")
    problems.push(`desktop.recovery must be "errorPage" or "reload" (got ${JSON.stringify(recovery)})`);
  for (const key of ["fullscreen", "skipTaskbar", "frameless"] as const) {
    const value = desktop?.window?.[key];
    if (value !== undefined && typeof value !== "boolean") problems.push(`desktop.window.${key} must be a boolean`);
  }
  const screenCapture = desktop?.screenCapture;
  if (screenCapture !== undefined && screenCapture !== "picker" && screenCapture !== "auto")
    problems.push(`desktop.screenCapture must be "picker" or "auto" (got ${JSON.stringify(screenCapture)})`);
  const webview2 = desktop?.webview2;
  if (webview2 !== undefined && webview2 !== "bootstrapper" && webview2 !== "standalone")
    problems.push(`desktop.webview2 must be "bootstrapper" or "standalone" (got ${JSON.stringify(webview2)})`);
  const publisher = desktop?.publisher;
  if (publisher !== undefined && (typeof publisher !== "string" || !publisher.trim() || /["\r\n]/.test(publisher)))
    problems.push("desktop.publisher must be a name on one line, without a double quote");
  checkMsix(desktop?.msix, problems);
  checkServerOrigins(desktop?.serverOrigins ?? [], problems);
  // A signed Mac build looks for the file: every other build runs without it.
  const profile = desktop?.provisioningProfile;
  if (profile !== undefined && (typeof profile !== "string" || !profile))
    problems.push(`desktop.provisioningProfile must be a path in the app folder (got ${JSON.stringify(profile)})`);
}
