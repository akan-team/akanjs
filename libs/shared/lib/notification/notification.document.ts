import type { Dayjs } from "akanjs/base";
import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

export class NotificationFilter extends from(cnst.Notification, (filter) => ({
  query: {},
  sort: {},
})) {}

export class Notification extends by(cnst.Notification) {}

interface HeldAnswer {
  digest: string;
  isDone: boolean;
}

export class NotificationModel extends into(Notification, NotificationFilter, cnst.notification, () => ({})) {
  private static readonly answers = "pushAnswer";
  //? A ticket's last second is still good, so what was answered with it is remembered a little longer.
  private static readonly answerMarginMinutes = 1;

  /** Null for the first answer to a push, which the caller now carries out, else the one that came before it. */
  async takeAnswer(slot: string, digest: string, until: Dayjs): Promise<HeldAnswer | null> {
    const answer: HeldAnswer = { digest, isDone: false };
    const expireAt = until.add(NotificationModel.answerMarginMinutes, "minute");
    if (await this.notificationCache.setIfAbsent(NotificationModel.answers, slot, answer, { expireAt })) return null;
    //? One let go between the two reads is as good as one that is still being carried out: the device comes back.
    return (await this.notificationCache.get<HeldAnswer>(NotificationModel.answers, slot)) ?? answer;
  }
  async keepAnswer(slot: string, digest: string, until: Dayjs) {
    const expireAt = until.add(NotificationModel.answerMarginMinutes, "minute");
    await this.notificationCache.set(NotificationModel.answers, slot, { digest, isDone: true }, { expireAt });
  }
  async dropAnswer(slot: string) {
    await this.notificationCache.delete(NotificationModel.answers, slot);
  }
}
