import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { AkanNativeConfig } from "../config.ts";

type PushConfig = NonNullable<AkanNativeConfig["push"]>;

const flagProblems = (at: string, values: Record<string, unknown>) =>
  Object.entries(values).flatMap(([key, value]) =>
    value === undefined || typeof value === "boolean" ? [] : [`${at}.${key} must be a boolean`],
  );

function channelProblems(channel: NonNullable<PushConfig["android"]>["channel"]): string[] {
  if (channel === undefined) return [];
  const c = channel as typeof channel | null;
  const problems: string[] = [];
  if (!c || typeof c.id !== "string" || !/^[A-Za-z0-9_.-]{1,100}$/.test(c.id))
    problems.push(`push.android.channel.id must be letters, digits, ".", "_" or "-" (got ${JSON.stringify(c?.id)})`);
  if (!c || typeof c.name !== "string" || !c.name.trim())
    problems.push("push.android.channel.name is required (the name users see in the app's notification settings)");
  if (c?.importance !== undefined && !["min", "low", "default", "high"].includes(c.importance))
    problems.push(
      `push.android.channel.importance must be "min", "low", "default" or "high" (got ${JSON.stringify(c.importance)})`,
    );
  if (c?.description !== undefined && typeof c.description !== "string")
    problems.push("push.android.channel.description must be text");
  return problems;
}

export function pushConfigProblems({ ios, android }: PushConfig = {}, appDir: string): string[] {
  const problems = channelProblems(android?.channel);
  const { smallIcon, color } = android ?? {};
  if (smallIcon !== undefined) {
    if (typeof smallIcon !== "string" || !smallIcon.toLowerCase().endsWith(".png"))
      problems.push(`push.android.smallIcon must be a path to a .png file (got ${JSON.stringify(smallIcon)})`);
    else if (!existsSync(resolve(appDir, smallIcon)))
      problems.push(`push.android.smallIcon: ${resolve(appDir, smallIcon)} not found`);
  }
  if (color !== undefined && (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color)))
    problems.push(`push.android.color must be a color like "#1a73e8" (got ${JSON.stringify(color)})`);
  return [
    ...problems,
    ...flagProblems("push.android", { senderPhoto: android?.senderPhoto }),
    ...flagProblems("push.ios", { senderPhoto: ios?.senderPhoto, pictures: ios?.pictures }),
  ];
}
