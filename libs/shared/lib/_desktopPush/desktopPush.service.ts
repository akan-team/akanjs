import { ApnsClient, PreviewMode, type PushNotificationMessage, PushNotificationServer } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { serve } from "akanjs/service";

import type * as cnst from "../cnst";
import type * as sig from "../sig";
import type * as srv from "../srv";

export interface DesktopTarget {
  userId: string;
  token: string;
  badge?: number;
}

export class DesktopPushService extends serve("desktopPush" as const, ({ service, signal }) => ({
  userService: service<srv.UserService>(),
  desktopPushSignal: signal<sig.DesktopPush>(),
})) {
  async send(targets: DesktopTarget[], fullMessage: PushNotificationMessage) {
    const { expireAt } = fullMessage;
    if (expireAt && !dayjs(expireAt).isAfter(dayjs())) return 0;
    const { title, body, url, imageUrl, tag, ...rest } = PushNotificationServer.clipped(fullMessage);
    const subtitle = ApnsClient.secondLineOf({ title, ...rest });
    return await this.deliver(targets, { title, subtitle, body, url, imageUrl, tag }, expireAt);
  }

  async sendBadge(targets: DesktopTarget[]) {
    return await this.deliver(targets, {});
  }

  private async deliver(targets: DesktopTarget[], content: Partial<cnst.DesktopMessage>, expireAt?: Date) {
    if (PreviewMode.isOn()) {
      this.logger.info(`Push skipped in a preview: ${targets.length} desktops.`);
      return 0;
    }
    const kept = await Promise.all(
      targets.map(async ({ userId, token, badge }) => {
        const message = { ...content, badge, messageId: Bun.randomUUIDv7() } as cnst.DesktopMessage;
        //? Kept first: a device that joins in between finds the message among the waiting ones.
        const isKept = await this.tried(async () => {
          await this.userService.desktopInbox.add(userId, token, message, expireAt);
        });
        await this.tried(async () => await this.desktopPushSignal.desktopMessages(userId, token, message));
        return isKept;
      }),
    );
    return kept.filter(Boolean).length;
  }

  private async tried(work: () => Promise<void>) {
    try {
      await work();
      return true;
    } catch (error) {
      this.logger.warn(`A push to a desktop failed: ${String(error)}`);
      return false;
    }
  }

  async listWaiting(userId: string, token: string) {
    return await this.userService.desktopInbox.list(userId, token);
  }

  async confirm(userId: string, token: string, messageIds: string[]) {
    await this.userService.desktopInbox.confirm(userId, token, messageIds);
    return true;
  }
}
