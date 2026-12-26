import type { PushPayload } from "@libs/shared/srvkit";
import { dayjs } from "akanjs/base";
import { serve } from "akanjs/service";

import * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";

export class PushLogService extends serve(db.pushLog, () => ({})) {
  async logPushes(userIds: string[], payload: PushPayload, content: string) {
    if (!userIds.length) return;
    await this.createPushLogMany(
      userIds.map((user) => ({
        user,
        title: payload.title,
        content,
        url: payload.url,
        tag: payload.tag,
        level: payload.level,
      })),
    );
  }

  async readPushLog(pushLogId: string, userId: string) {
    const pushLog = await this.loadPushLog(pushLogId);
    if (pushLog?.user !== userId) throw new Err("pushLog.error.notRecipient", undefined, { statusCode: 403 });
    return await pushLog.read().save();
  }

  async readAllPushLogOfUser(userId: string) {
    await this.updateUnreadOfUser(userId).set({ status: "read" });
    return true;
  }

  async unreadPushLogNumOfUser(userId: string) {
    return await this.countUnreadOfUser(userId);
  }

  //? A hard delete: every chat message writes a row per recipient, so soft removal would never shrink the table.
  async purgeExpired(now = dayjs()) {
    const purged = await this.purgeCreatedBefore(now.subtract(cnst.PushLog.keepDays, "day"));
    this.logger.info(`Purged ${purged} push logs older than ${cnst.PushLog.keepDays} days`);
    return purged;
  }
}
