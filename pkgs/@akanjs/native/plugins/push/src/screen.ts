import { type NativeRequest, notificationData, notifyShell } from "../../../packages/desktop/src/notifications.ts";
import type { DesktopContext, NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import type { PushMessage, PushPresentation } from "./index.ts";
import { type Arrived, bodyOf, isPush, messageOf, notificationId } from "./message.ts";

/** Where a message appears: in the pages that listen, on the app's badge and among the system's notifications. */
export class PushScreen {
  readonly received = new Set<(message: PushMessage) => unknown>();
  readonly #presentations = new Map<number, PushPresentation>();
  #front: number | null = null;

  setPresentation(window: number, presentation: PushPresentation) {
    this.#presentations.set(window, presentation);
  }

  forgetWindow(window: number) {
    this.#presentations.delete(window);
  }

  onWindow({ event, window, value }: NativeEvent) {
    if (event === "focused" && typeof window === "number") {
      if (value === true) this.#front = window;
      else if (this.#front === window) this.#front = null;
    } else if (event === "destroyed" && this.#front === window) this.#front = null;
  }

  async present(ctx: DesktopContext, arrived: Arrived) {
    const message = messageOf(arrived);
    const { messageId, badge } = arrived;
    for (const emit of this.received) emit(message);
    if (badge !== undefined && (this.#front === null || this.#presentations.get(this.#front)?.badge))
      await ctx.shell("dock.setBadge", { label: badge ? String(badge) : null }).catch(() => undefined);
    if (arrived.title !== undefined && this.#isShown(message))
      await notifyShell(ctx, "notify.add", {
        items: [
          {
            id: notificationId(arrived),
            title: arrived.title,
            body: bodyOf(arrived),
            at: Date.now(),
            data: JSON.stringify({ messageId, ...message.data }),
          },
        ],
      });
  }

  async has(ctx: DesktopContext, messageId: string) {
    const delivered = await this.#delivered(ctx).catch(() => []);
    return delivered.some((request) => notificationData(request)?.messageId === messageId);
  }

  async clear(ctx: DesktopContext) {
    const ids = (await this.#delivered(ctx)).flatMap(({ id }) => (id ? [id] : []));
    if (ids.length) await notifyShell(ctx, "notify.removeDelivered", { ids });
  }

  async #delivered(ctx: DesktopContext) {
    return ((await notifyShell(ctx, "notify.delivered")) as NativeRequest[]).filter(isPush);
  }

  #isShown(message: PushMessage) {
    if (this.#front === null) return true;
    const { banner, list, except } = this.#presentations.get(this.#front) ?? {};
    if (!banner && !list) return false;
    const value = except ? message.data[except.key] : undefined;
    return typeof value !== "string" || !except?.values.includes(value);
  }
}
