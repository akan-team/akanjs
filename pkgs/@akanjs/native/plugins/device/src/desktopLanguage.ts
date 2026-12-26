import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";

export async function run(cmd: string[]): Promise<string> {
  try {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return code === 0 ? out : "";
  } catch {
    return ""; // tool missing
  }
}

/** The first entry of `defaults read -g AppleLanguages`: ( "en-KR", en, ... ). */
export function parseAppleLanguages(out: string): string | null {
  const first = out
    .replace(/^[\s(]+/, "")
    .split(/[,\n)]/)[0]
    ?.trim()
    .replace(/^"|"$/g, "");
  return first ? first.replace(/_/g, "-") : null;
}

/**
 * The user's language from the POSIX locale variables, in gettext's order for messages:
 * LANGUAGE (a list), LC_ALL, LC_MESSAGES, LANG. "ko_KR.UTF-8" → "ko-KR", "sr_RS@latin" →
 * "sr-Latn-RS"; C and POSIX are no language.
 */
export function posixLanguage(env: Record<string, string | undefined>): string | null {
  const candidates = [...(env.LANGUAGE ?? "").split(":"), env.LC_ALL, env.LC_MESSAGES, env.LANG];
  for (const value of candidates) {
    const m = value?.trim().match(/^([A-Za-z]{2,3})(?:_([A-Za-z]{2}|\d{3}))?(?:\.[^@]*)?(?:@(\w+))?$/);
    if (!m || /^(c|posix)$/i.test(m[1]!)) continue;
    const script = { latin: "Latn", cyrillic: "Cyrl" }[m[3]?.toLowerCase() ?? ""];
    return [m[1]!.toLowerCase(), script, m[2]?.toUpperCase()].filter(Boolean).join("-");
  }
  return null;
}

// The WebView and Bun's Intl follow the app bundle's localizations and LANG, not the user's list.
/** The first language of the person's list. */
export const desktopLanguage = async (
  ctx: Pick<DesktopContext, "shell">,
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): Promise<string> =>
  (platform === "darwin"
    ? parseAppleLanguages(await run(["/usr/bin/defaults", "read", "-g", "AppleLanguages"]))
    : platform === "win32"
      ? ((await ctx.shell("device.language")) as { tag: string | null }).tag
      : posixLanguage(env)) ?? Intl.DateTimeFormat().resolvedOptions().locale;
