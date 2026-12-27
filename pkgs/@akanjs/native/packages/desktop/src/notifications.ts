// The shell's notify.* ops for the plugins that show notifications (local-notifications, push). Each tells its own by the
// request's id: local-notifications uses numbers, push a prefix.
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toastActivator } from "./msix.ts";
import type { DesktopContext } from "./plugin.ts";

/** A request as notify.rs reports it (pending, delivered, events). */
export interface NativeRequest {
  id: string | null;
  title: string | null;
  body: string | null;
  /** userInfo data: JSON text. */
  data: string | null;
  /** userInfo target time, epoch ms. */
  at: number | null;
  every: string | null;
  /** Next date of a calendar (repeating) trigger. */
  next: number | null;
  /** When it was shown (delivered list). */
  date: number | null;
  /** Carries the marker of this runtime. */
  ours: boolean;
}

/** UNAuthorizationStatus: 0 notDetermined, 1 denied, 2 authorized, 3 provisional, 4 ephemeral. */
export function permissionState(status: number): "granted" | "denied" | "prompt" {
  if (status === 2 || status === 3 || status === 4) return "granted";
  if (status === 1) return "denied";
  return "prompt";
}

/** The data a plugin put on its notification. */
export function notificationData(r: NativeRequest): Record<string, unknown> | undefined {
  if (r.data === null) return undefined;
  try {
    const value = JSON.parse(r.data);
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export const pendingStorePath = (ctx: Pick<DesktopContext, "appDataDir">) => join(ctx.appDataDir, "notifications.json");

/** The pictures of the notifications that wait or are shown. On Windows they stay on this PC. */
export const noticePicturesDir = (ctx: Pick<DesktopContext, "appLocalDataDir">) =>
  join(ctx.appLocalDataDir, "notification-pictures");

/**
 * What a notify.* op carries besides its own arguments: the app it is for, on Windows with the COM class a click calls,
 * and on Windows and Linux the file the shell keeps the pending notifications in, so they are scheduled again at the
 * next launch (notify_schedule.rs).
 */
export const notifyTarget = (
  ctx: Pick<DesktopContext, "app" | "appDataDir">,
  platform: NodeJS.Platform = process.platform,
) => ({
  app: {
    id: ctx.app.id,
    name: ctx.app.name,
    ...(platform === "win32" ? { activator: toastActivator(ctx.app.id) } : {}),
    ...(ctx.app.packagedAs === "msix" ? { packaged: true } : {}),
  },
  ...(platform === "darwin" ? {} : { store: pendingStorePath(ctx) }),
});

type Notifier = Pick<DesktopContext, "app" | "appDataDir" | "appLocalDataDir" | "shell">;

export const notifyShell = (ctx: Omit<Notifier, "appLocalDataDir">, op: string, args: Record<string, unknown> = {}) =>
  ctx.shell(op, { ...args, ...notifyTarget(ctx) });

/**
 * Whether the shell needs a notify.* op as the app starts. On Windows always: it registers the class Windows waits for
 * when a click started the app. On Linux for the pending notifications of the last run; macOS keeps them by itself.
 */
export const notifiesAtStart = (
  ctx: Pick<DesktopContext, "appDataDir">,
  platform: NodeJS.Platform = process.platform,
): boolean => platform === "win32" || (platform !== "darwin" && existsSync(pendingStorePath(ctx)));

/**
 * What an app that once had local-notifications left to be shown, dropped by a version without it: push alone would go on
 * restoring it, and Windows shows the copies it holds by itself. Called ahead of the plugins' own notify.* ops.
 */
export async function forgetReminders(
  ctx: Notifier,
  plugins: readonly { id: string }[],
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const store = pendingStorePath(ctx);
  if (plugins.some(({ id }) => id === "local-notifications") || !existsSync(store)) return;
  try {
    if (platform === "win32") {
      // Restoring none takes the copies back. The file goes last: a start that ends before is made good by the next.
      writeFileSync(store, "[]");
      await notifyShell(ctx, "notify.restore");
    }
    rmSync(store, { force: true });
    rmSync(noticePicturesDir(ctx), { recursive: true, force: true });
  } catch (error) {
    console.error("[akan-native] cannot forget the reminders of an earlier version", error);
  }
}

export const permissionStatus = async (ctx: DesktopContext) =>
  ((await notifyShell(ctx, "notify.status")) as { status: number }).status;

export type NotificationPermission = ReturnType<typeof createNotificationPermission>;

interface Prompt {
  //? From the moment its prompt is on screen until it is answered, macOS reports the permission as denied and fails a
  //? second request.
  prompting: boolean;
  asking?: Promise<ReturnType<typeof permissionState>>;
}

const prompts = new WeakMap<DesktopContext["app"], Prompt>();

const promptOf = ({ app }: DesktopContext): Prompt => {
  const prompt = prompts.get(app) ?? { prompting: false };
  prompts.set(app, prompt);
  return prompt;
};

/** The one permission an app has for its notifications, whichever plugin asks for it. */
export function createNotificationPermission(plugin: string) {
  let deniedReported = false;
  const reportDenied = (ctx: DesktopContext) => {
    if (deniedReported) return;
    deniedReported = true;
    const why =
      process.platform === "darwin"
        ? `macOS denies notifications for the bundle id ${ctx.app.id}. It asks once per bundle id, whatever the build or its signature, and a prompt still open when the app quits counts as a refusal. Turn them on in System Settings › Notifications`
        : `notifications for ${ctx.app.name} are turned off (Settings › System › Notifications)`;
    console.warn(`[akan-native] ${plugin}: requestPermission answers "denied" without a prompt: ${why}`);
  };
  // provisional: quiet delivery without a prompt; a later request without it still prompts (iOS).
  const request = async (ctx: DesktopContext, provisional: boolean) => {
    const prompt = promptOf(ctx);
    const now = await permissionStatus(ctx);
    if (now === 1) reportDenied(ctx);
    if (now !== 0 && !(now === 3 && !provisional)) return permissionState(now);
    if (!provisional) prompt.prompting = true;
    try {
      const after = (await notifyShell(ctx, "notify.request", { provisional })) as { status: number };
      return permissionState(after.status);
    } finally {
      if (!provisional) prompt.prompting = false;
    }
  };
  return {
    async check(ctx: DesktopContext) {
      const now = await permissionStatus(ctx);
      return promptOf(ctx).prompting && now === 1 ? ("prompt" as const) : permissionState(now);
    },
    async request(ctx: DesktopContext, { provisional = false }: { provisional?: boolean } = {}) {
      const prompt = promptOf(ctx);
      if (prompt.asking) return await prompt.asking;
      if (provisional) return await request(ctx, true);
      prompt.asking = request(ctx, false).finally(() => {
        prompt.asking = undefined;
      });
      return await prompt.asking;
    },
  };
}
