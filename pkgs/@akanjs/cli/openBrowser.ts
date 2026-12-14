import { spawn } from "node:child_process";

//? `cmd /c start` reads `&`, `|` and `^` in the URL as shell syntax, and an MCP server picks its OAuth authorize URL.
export const browserCommandOf = (url: string, platform: NodeJS.Platform = process.platform): string[] | null => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const href = parsed.href;
  if (platform === "darwin") return ["open", href];
  if (platform === "win32") return ["rundll32", "url.dll,FileProtocolHandler", href];
  return ["xdg-open", href];
};

export function openBrowser(url: string): Promise<void> {
  const command = browserCommandOf(url);
  if (!command) return Promise.resolve();
  const child = spawn(command[0], command.slice(1), { detached: true, stdio: "ignore" });
  child.on("error", () => {
    // Browser opening is a convenience feature; callers can continue with the printed URL.
  });
  child.unref();
  return Promise.resolve();
}
